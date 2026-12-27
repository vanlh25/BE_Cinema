import { HttpStatus, Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, MoreThan, QueryFailedError } from 'typeorm';
import { ApiResponse } from '../../core/dto/ApiResponse.dto';
import { CustomException } from '../../core/exceptions/custom.exception';
import { ERoomType, ESeatType } from '../cinema/enums/cinema.enum';
import { TicketPrice } from '../ticket/entities/ticket-price.entity';
import { CreateHolidayDto, UpdatePriceRulesDto } from './dto/pricing.dto';
import { Holiday } from './entities/holiday.entity';
import {
  PRICE_SETTINGS_ID,
  PriceSettings,
} from './entities/price-settings.entity';
import { PriceTimeSlot } from './entities/price-time-slot.entity';
import { EAudienceType } from './enums/pricing.enum';
import {
  calculateSeatPrice,
  findBasePrice,
  IPriceRules,
  IShowtimePricing,
} from './utils/seat-price';

export interface IPriceRulesResponse {
  settings: PriceSettings;
  timeSlots: PriceTimeSlot[];
  holidays: Holiday[];
}

// Giá các đối tượng của một loại ghế; ghế đôi chỉ có giá người lớn
export interface ISeatTypePrice {
  seatType: ESeatType;
  adult: number;
  student: number | null;
  child: number | null;
}

const DAY_START = '00:00';
const PG_UNIQUE_VIOLATION = '23505';

/** Nơi duy nhất tính giá vé, để lịch chiếu, sơ đồ ghế, báo giá và đơn luôn ra cùng một số. */
@Injectable()
export class PricingService {
  constructor(
    @InjectDataSource()
    private readonly dataSource: DataSource,
  ) {}

  /** Nạp toàn bộ quy tắc giá một lần để tính cho nhiều suất và nhiều ghế. */
  async loadRules(): Promise<IPriceRules> {
    const [prices, settings, timeSlots, holidays] = await Promise.all([
      this.dataSource.getRepository(TicketPrice).find(),
      this.loadSettings(),
      this.dataSource.getRepository(PriceTimeSlot).find(),
      this.dataSource.getRepository(Holiday).find(),
    ]);
    return {
      prices,
      settings,
      timeSlots,
      holidays: new Set(holidays.map((holiday) => holiday.date)),
    };
  }

  /**
   * Giá theo từng loại ghế có trong phòng của một suất.
   *
   * @param canSellChild false khi phim giới hạn từ 13 tuổi trở lên
   * @returns Mảng rỗng khi quản lý chưa cài giá gốc cho phòng và ngày này
   */
  listSeatPrices(
    rules: IPriceRules,
    showtime: IShowtimePricing,
    seatTypes: ESeatType[],
    canSellChild: boolean,
  ): ISeatTypePrice[] {
    const base = findBasePrice(rules, showtime);
    if (!base) {
      return [];
    }
    const priceOf = (seatType: ESeatType, audience: EAudienceType) =>
      calculateSeatPrice(rules, showtime, base, seatType, audience);
    return [...new Set(seatTypes)].map((seatType) => {
      const isForTwo =
        seatType === ESeatType.COUPLE || showtime.roomType === ERoomType.COUPLE;
      return {
        seatType,
        adult: priceOf(seatType, EAudienceType.ADULT),
        student: isForTwo ? null : priceOf(seatType, EAudienceType.STUDENT),
        child:
          isForTwo || !canSellChild
            ? null
            : priceOf(seatType, EAudienceType.CHILD),
      };
    });
  }

  // ─── QUẢN LÝ QUY TẮC GIÁ (ADMIN) ──────────────────────────────────────

  async getRules(): Promise<ApiResponse<IPriceRulesResponse>> {
    const [settings, timeSlots, holidays] = await Promise.all([
      this.loadSettings(),
      this.dataSource
        .getRepository(PriceTimeSlot)
        .find({ order: { startTime: 'ASC' } }),
      this.dataSource.getRepository(Holiday).find({ order: { date: 'ASC' } }),
    ]);
    return new ApiResponse(true, 'Lấy quy tắc giá vé thành công', {
      settings,
      timeSlots,
      holidays,
    });
  }

  /**
   * Lưu các khoản cộng, giảm và thay toàn bộ khung giờ trong một transaction.
   *
   * @throws CustomException (400) Khi khung giờ trùng, không phủ từ 00:00 hoặc có vé rẻ tới 0 đồng
   */
  async updateRules(
    dto: UpdatePriceRulesDto,
  ): Promise<ApiResponse<IPriceRulesResponse>> {
    const { timeSlots, ...settings } = dto;
    const startTimes = new Set(timeSlots.map((slot) => slot.startTime));
    if (startTimes.size !== timeSlots.length || !startTimes.has(DAY_START)) {
      throw new CustomException(
        HttpStatus.BAD_REQUEST,
        'INVALID_TIME_SLOTS',
        'Các khung giờ phải khác nhau và có một khung bắt đầu từ 00:00',
      );
    }
    await this.assertPricesStayPositive(dto);

    await this.dataSource.transaction(async (manager) => {
      // Khóa dòng cài đặt để hai quản lý cùng lưu không trộn khung giờ của nhau
      await manager.findOne(PriceSettings, {
        where: { id: PRICE_SETTINGS_ID },
        lock: { mode: 'pessimistic_write' },
      });
      await manager.save(PriceSettings, { id: PRICE_SETTINGS_ID, ...settings });
      await manager.createQueryBuilder().delete().from(PriceTimeSlot).execute();
      await manager.insert(
        PriceTimeSlot,
        timeSlots.map(({ startTime, amount }) => ({ startTime, amount })),
      );
    });
    const rules = await this.getRules();
    return new ApiResponse(true, 'Đã lưu quy tắc giá vé', rules.data);
  }

  /** @throws CustomException (409) Khi ngày này đã có trong danh sách */
  async addHoliday(dto: CreateHolidayDto): Promise<ApiResponse<Holiday>> {
    try {
      const saved = await this.dataSource
        .getRepository(Holiday)
        .save({ date: dto.date, name: dto.name });
      return new ApiResponse(true, 'Đã thêm ngày lễ', saved);
    } catch (error) {
      if (
        error instanceof QueryFailedError &&
        (error.driverError as { code?: string }).code === PG_UNIQUE_VIOLATION
      ) {
        throw new CustomException(
          HttpStatus.CONFLICT,
          'HOLIDAY_EXISTS',
          'Ngày này đã có trong danh sách ngày lễ',
        );
      }
      throw error;
    }
  }

  async removeHoliday(id: number): Promise<ApiResponse<null>> {
    const result = await this.dataSource.getRepository(Holiday).delete({ id });
    if (!result.affected) {
      throw new CustomException(
        HttpStatus.NOT_FOUND,
        'HOLIDAY_NOT_FOUND',
        'Không tìm thấy ngày lễ',
      );
    }
    return new ApiResponse(true, 'Đã xóa ngày lễ', null);
  }

  private async loadSettings(): Promise<PriceSettings> {
    const settings = await this.dataSource
      .getRepository(PriceSettings)
      .findOne({ where: { id: PRICE_SETTINGS_ID } });
    if (!settings) {
      throw new CustomException(
        HttpStatus.INTERNAL_SERVER_ERROR,
        'PRICE_SETTINGS_MISSING',
        'Chưa có cấu hình phụ thu giá vé',
      );
    }
    return settings;
  }

  /** Chặn nhập nhầm khiến suất rẻ nhất bán vé 0 đồng. */
  private async assertPricesStayPositive(
    dto: UpdatePriceRulesDto,
  ): Promise<void> {
    const prices = await this.dataSource
      .getRepository(TicketPrice)
      .find({ where: { price: MoreThan(0) } });
    if (prices.length === 0) {
      return;
    }
    const cheapest = Math.min(...prices.map((item) => item.price));
    const lowestSlot = Math.min(...dto.timeSlots.map((slot) => slot.amount));
    const largestDiscount = Math.max(dto.studentDiscount, dto.childDiscount);
    if (cheapest + lowestSlot - largestDiscount <= 0) {
      throw new CustomException(
        HttpStatus.BAD_REQUEST,
        'PRICE_TOO_LOW',
        'Các mức giảm cộng lại đang lớn hơn giá vé rẻ nhất, hãy giảm bớt',
      );
    }
  }
}
