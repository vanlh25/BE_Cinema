import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, In, IsNull, Repository } from 'typeorm';
import { ApiResponse } from '../../core/dto/ApiResponse.dto';
import { CustomException } from '../../core/exceptions/custom.exception';
import { IAuthenticatedUser } from '../../core/security/jwt/jwt-payload.interface';
import { getStaffCinemaId } from '../../core/security/roles/staff-scope';
import { Cinema } from '../cinema/entities/cinema.entity';
import { Payment } from '../payment/entities/payment.entity';
import { EPaymentMethod } from '../payment/enums/payment.enum';
import { startOfVietnamDay } from '../showtime/utils/vietnam-day';
import { EUserRole } from '../users/enums/user.enum';
import {
  CloseShiftDto,
  EShiftStatus,
  GetShiftsQueryDto,
  OpenShiftDto,
} from './dto/shift.dto';
import { CounterShift } from './entities/counter-shift.entity';

const DAY_MS = 24 * 60 * 60 * 1000;

interface IShiftTotals {
  orderCount: number;
  cashTotal: number;
  transferTotal: number;
  cardTotal: number;
}

export interface IShiftSummary extends IShiftTotals {
  id: number;
  staffId: number;
  staffName: string;
  cinemaId: number;
  cinemaName: string;
  openingCash: number;
  openedAt: Date;
  closedAt: Date | null;
  countedCash: number | null;
  note: string | null;
  // Tiền đầu ca cộng tiền mặt đã thu
  expectedCash: number;
  // Dương là thừa, âm là thiếu; trống khi ca chưa chốt
  difference: number | null;
}

const EMPTY_TOTALS: IShiftTotals = {
  orderCount: 0,
  cashTotal: 0,
  transferTotal: 0,
  cardTotal: 0,
};

/** Mở ca, chốt ca và đối chiếu tiền thu tại quầy. */
@Injectable()
export class ShiftService {
  private readonly logger = new Logger(ShiftService.name);

  constructor(
    @InjectRepository(CounterShift)
    private readonly shiftRepository: Repository<CounterShift>,
    @InjectRepository(Payment)
    private readonly paymentRepository: Repository<Payment>,
    @InjectRepository(Cinema)
    private readonly cinemaRepository: Repository<Cinema>,
    @InjectDataSource()
    private readonly dataSource: DataSource,
  ) {}

  /** Ca đang mở của người gọi, null khi chưa mở ca. */
  async getCurrentShift(
    userId: number,
  ): Promise<ApiResponse<IShiftSummary | null>> {
    const shift = await this.shiftRepository.findOne({
      where: { staffId: userId, closedAt: IsNull() },
      relations: ['staff', 'cinema'],
    });
    const [summary] = shift ? await this.toSummaries([shift]) : [null];
    return new ApiResponse(true, 'Lấy ca hiện tại thành công', summary);
  }

  /**
   * Mở ca bán vé.
   *
   * @throws CustomException (400) Khi quản lý chưa chọn rạp
   * @throws CustomException (409) Khi người này còn một ca chưa chốt
   */
  async openShift(
    user: IAuthenticatedUser,
    dto: OpenShiftDto,
  ): Promise<ApiResponse<IShiftSummary>> {
    const cinemaId = getStaffCinemaId(user) ?? dto.cinemaId;
    if (!cinemaId) {
      throw new CustomException(
        HttpStatus.BAD_REQUEST,
        'CINEMA_REQUIRED',
        'Vui lòng chọn rạp để mở ca',
      );
    }
    if (!(await this.cinemaRepository.exists({ where: { id: cinemaId } }))) {
      throw new CustomException(
        HttpStatus.NOT_FOUND,
        'CINEMA_NOT_FOUND',
        'Không tìm thấy rạp',
      );
    }
    // Chỉ mục duy nhất ở database quyết định, nên bấm hai lần cùng lúc cũng chỉ mở được một ca
    const inserted = await this.shiftRepository
      .createQueryBuilder()
      .insert()
      .values({ staffId: user.id, cinemaId, openingCash: dto.openingCash })
      .orIgnore()
      .returning('id')
      .execute();
    if ((inserted.raw as unknown[]).length === 0) {
      throw new CustomException(
        HttpStatus.CONFLICT,
        'SHIFT_ALREADY_OPEN',
        'Bạn còn một ca chưa chốt, hãy chốt ca đó trước',
      );
    }
    this.logger.log(`Người dùng #${user.id} mở ca tại rạp #${cinemaId}`);
    const current = await this.getCurrentShift(user.id);
    return new ApiResponse(true, 'Đã mở ca', current.data!);
  }

  /**
   * Chốt ca: ghi số tiền mặt đếm được để so với số hệ thống tính.
   *
   * @throws CustomException (403) Khi chốt ca của người khác mà không phải quản lý
   * @throws CustomException (400) Khi lệch tiền mà không ghi lý do
   */
  async closeShift(
    shiftId: number,
    user: IAuthenticatedUser,
    dto: CloseShiftDto,
  ): Promise<ApiResponse<IShiftSummary>> {
    await this.dataSource.transaction(async (manager) => {
      // Bước 1: Khóa ca để không đơn nào kịp thu tiền vào ca trong lúc đang chốt
      const shift = await manager.findOne(CounterShift, {
        where: { id: shiftId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!shift) {
        throw new CustomException(
          HttpStatus.NOT_FOUND,
          'SHIFT_NOT_FOUND',
          'Không tìm thấy ca bán vé',
        );
      }
      if (shift.staffId !== user.id && user.role !== EUserRole.ADMIN) {
        throw new CustomException(
          HttpStatus.FORBIDDEN,
          'FORBIDDEN',
          'Bạn chỉ được chốt ca của mình',
        );
      }
      if (shift.closedAt) {
        throw new CustomException(
          HttpStatus.CONFLICT,
          'SHIFT_CLOSED',
          'Ca này đã được chốt',
        );
      }

      // Bước 2: So tiền đếm được với tiền hệ thống tính, lệch thì phải có lý do
      const totals = await this.sumPayments(manager, [shiftId]);
      const expectedCash =
        shift.openingCash + (totals.get(shiftId)?.cashTotal ?? 0);
      if (dto.countedCash !== expectedCash && !dto.note) {
        throw new CustomException(
          HttpStatus.BAD_REQUEST,
          'SHIFT_NOTE_REQUIRED',
          `Tiền mặt đang lệch ${(dto.countedCash - expectedCash).toLocaleString('vi-VN')} đ so với hệ thống, vui lòng ghi lý do`,
        );
      }

      // Bước 3: Lưu kết quả chốt ca
      await manager.update(
        CounterShift,
        { id: shiftId },
        {
          closedAt: new Date(),
          closedById: user.id,
          countedCash: dto.countedCash,
          note: dto.note || null,
        },
      );
    });
    const shift = await this.shiftRepository.findOneOrFail({
      where: { id: shiftId },
      relations: ['staff', 'cinema'],
    });
    const [summary] = await this.toSummaries([shift]);
    return new ApiResponse(true, 'Đã chốt ca', summary);
  }

  /** Danh sách ca, mới nhất trước. Nhân viên chỉ thấy ca của mình, quản lý thấy mọi ca. */
  async getShifts(
    user: IAuthenticatedUser,
    query: GetShiftsQueryDto,
  ): Promise<ApiResponse<IShiftSummary[]>> {
    const { page, pageSize, cinemaId, status, date } = query;
    const builder = this.shiftRepository
      .createQueryBuilder('shift')
      .innerJoinAndSelect('shift.staff', 'staff')
      .innerJoinAndSelect('shift.cinema', 'cinema')
      .orderBy('shift.openedAt', 'DESC')
      .addOrderBy('shift.id', 'DESC')
      .skip((page - 1) * pageSize)
      .take(pageSize);
    if (user.role !== EUserRole.ADMIN) {
      builder.andWhere('shift.staffId = :staffId', { staffId: user.id });
    }
    if (cinemaId) {
      builder.andWhere('shift.cinemaId = :cinemaId', { cinemaId });
    }
    if (status) {
      builder.andWhere(
        `shift.closedAt IS ${status === EShiftStatus.OPEN ? '' : 'NOT '}NULL`,
      );
    }
    if (date) {
      const dayStart = startOfVietnamDay(date);
      builder.andWhere(
        'shift.openedAt >= :dayStart AND shift.openedAt < :dayEnd',
        { dayStart, dayEnd: new Date(dayStart.getTime() + DAY_MS) },
      );
    }
    const [shifts, totalItems] = await builder.getManyAndCount();
    return new ApiResponse(
      true,
      'Lấy danh sách ca thành công',
      await this.toSummaries(shifts),
      {
        page,
        pageSize,
        totalItems,
        totalPages: Math.ceil(totalItems / pageSize),
      },
    );
  }

  /**
   * Lấy ca đang mở để ghi nhận một khoản thu tại quầy. Ca bị khóa tới hết transaction nên không thể chốt giữa chừng.
   *
   * @returns ID ca nhận khoản thu
   * @throws CustomException (409) Khi chưa mở ca hoặc ca đang mở thuộc rạp khác
   */
  async lockOpenShift(
    manager: EntityManager,
    staffId: number,
    cinemaId: number,
  ): Promise<number> {
    const shift = await manager.findOne(CounterShift, {
      where: { staffId, closedAt: IsNull() },
      lock: { mode: 'pessimistic_read' },
    });
    if (!shift) {
      throw new CustomException(
        HttpStatus.CONFLICT,
        'SHIFT_REQUIRED',
        'Bạn chưa mở ca, hãy mở ca trước khi thu tiền',
      );
    }
    if (shift.cinemaId !== cinemaId) {
      throw new CustomException(
        HttpStatus.CONFLICT,
        'SHIFT_WRONG_CINEMA',
        'Ca đang mở thuộc rạp khác, hãy chốt ca đó rồi mở ca tại rạp này',
      );
    }
    return shift.id;
  }

  // ─── PRIVATE HELPERS ──────────────────────────────────────────────────

  private async toSummaries(shifts: CounterShift[]): Promise<IShiftSummary[]> {
    const totals = await this.sumPayments(
      this.paymentRepository.manager,
      shifts.map((shift) => shift.id),
    );
    return shifts.map((shift) => {
      const sums = totals.get(shift.id) ?? EMPTY_TOTALS;
      const expectedCash = shift.openingCash + sums.cashTotal;
      return {
        id: shift.id,
        staffId: shift.staffId,
        staffName: shift.staff.fullName || shift.staff.email,
        cinemaId: shift.cinemaId,
        cinemaName: shift.cinema.name,
        openingCash: shift.openingCash,
        openedAt: shift.openedAt,
        closedAt: shift.closedAt,
        countedCash: shift.countedCash,
        note: shift.note,
        ...sums,
        expectedCash,
        difference:
          shift.countedCash === null ? null : shift.countedCash - expectedCash,
      };
    });
  }

  /**
   * Cộng tiền đã thu của nhiều ca bằng một truy vấn. Không lọc theo trạng thái thanh toán:
   * đơn hoàn tiền sau này không làm đổi số tiền đã thu trong ca.
   */
  private async sumPayments(
    manager: EntityManager,
    shiftIds: number[],
  ): Promise<Map<number, IShiftTotals>> {
    const result = new Map<number, IShiftTotals>();
    if (shiftIds.length === 0) {
      return result;
    }
    const rows = await manager
      .createQueryBuilder(Payment, 'payment')
      .select('payment.shiftId', 'shiftId')
      .addSelect('payment.method', 'method')
      .addSelect('COUNT(payment.id)', 'count')
      .addSelect('SUM(payment.amount)', 'total')
      .where({ shiftId: In(shiftIds) })
      .groupBy('payment.shiftId')
      .addGroupBy('payment.method')
      .getRawMany<{
        shiftId: number;
        method: EPaymentMethod;
        count: string;
        total: string;
      }>();
    for (const row of rows) {
      const sums = result.get(row.shiftId) ?? { ...EMPTY_TOTALS };
      const total = Number(row.total);
      sums.orderCount += Number(row.count);
      if (row.method === EPaymentMethod.CASH) sums.cashTotal += total;
      if (row.method === EPaymentMethod.BANK_TRANSFER)
        sums.transferTotal += total;
      if (row.method === EPaymentMethod.CARD) sums.cardTotal += total;
      result.set(row.shiftId, sums);
    }
    return result;
  }
}
