import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager, In } from 'typeorm';
import { CustomException } from '../../core/exceptions/custom.exception';
import {
  EBookingStatus,
  ESeatHoldStatus,
} from '../booking/enums/booking.enum';
import { Showtime } from './entities/showtime.entity';
import { EShowtimeStatus } from './enums/EShowTimeStatus.enum';

export interface IImpactScope {
  cinemaId?: number;
  roomId?: number;
  movieId?: number;
  // Chỉ tính các suất bắt đầu sau mốc này, dùng khi rút ngắn ngày chiếu
  startsAfter?: Date;
}

export interface IAffectedShowtime {
  id: number;
  orderCount: number;
  seatCount: number;
}

interface IRawAffectedShowtime {
  id: number;
  orderCount: string;
  seatCount: string;
}

/** Tính và xử lý ảnh hưởng tới vé đã bán khi ngưng rạp, phòng, phim hoặc đổi suất chiếu. */
@Injectable()
export class ShowtimeImpactService {
  private readonly logger = new Logger(ShowtimeImpactService.name);

  constructor(
    @InjectDataSource()
    private readonly dataSource: DataSource,
    private readonly eventEmitter: EventEmitter2,
  ) {}

  /** Các suất chưa bắt đầu trong phạm vi, kèm số đơn và số ghế khách đã đặt. */
  async findUpcoming(scope: IImpactScope): Promise<IAffectedShowtime[]> {
    const now = new Date();
    const builder = this.dataSource
      .getRepository(Showtime)
      .createQueryBuilder('showtime')
      .innerJoin('showtime.room', 'room')
      .leftJoin(
        'showtime.bookings',
        'booking',
        'booking.status IN (:...orderStatuses)',
        { orderStatuses: [EBookingStatus.PENDING, EBookingStatus.PAID] },
      )
      .leftJoin(
        'booking.seatHolds',
        'hold',
        'hold.status = :confirmed',
        { confirmed: ESeatHoldStatus.CONFIRMED },
      )
      .select('showtime.id', 'id')
      // Một đơn có nhiều ghế nên phải đếm đơn không trùng
      .addSelect('COUNT(DISTINCT booking.id)', 'orderCount')
      .addSelect('COUNT(hold.id)', 'seatCount')
      .where('showtime.status = :scheduled', {
        scheduled: EShowtimeStatus.SCHEDULED,
      })
      .andWhere('showtime.publicStartTime > :from', {
        from:
          scope.startsAfter && scope.startsAfter > now
            ? scope.startsAfter
            : now,
      })
      .groupBy('showtime.id');

    if (scope.cinemaId) {
      builder.andWhere('room.cinemaId = :cinemaId', {
        cinemaId: scope.cinemaId,
      });
    }
    if (scope.roomId) {
      builder.andWhere('showtime.roomId = :roomId', { roomId: scope.roomId });
    }
    if (scope.movieId) {
      builder.andWhere('showtime.movieId = :movieId', {
        movieId: scope.movieId,
      });
    }
    const rows = await builder.getRawMany<IRawAffectedShowtime>();
    // PostgreSQL trả kết quả COUNT dạng chuỗi
    return rows.map((row) => ({
      id: Number(row.id),
      orderCount: Number(row.orderCount),
      seatCount: Number(row.seatCount),
    }));
  }

  /** Số đơn và ghế khách đã đặt ở một suất, kể cả suất đang chiếu. */
  async countOrders(showtimeId: number): Promise<IAffectedShowtime> {
    const [row] = await this.dataSource.query<IRawAffectedShowtime[]>(
      `SELECT COUNT(DISTINCT b."id") AS "orderCount", COUNT(h."id") AS "seatCount"
       FROM "bookings" b
       LEFT JOIN "seat_holds" h ON h."bookingId" = b."id" AND h."status" = $2
       WHERE b."showtimeId" = $1 AND b."status" IN ($3, $4)`,
      [
        showtimeId,
        ESeatHoldStatus.CONFIRMED,
        EBookingStatus.PENDING,
        EBookingStatus.PAID,
      ],
    );
    return {
      id: showtimeId,
      orderCount: Number(row.orderCount),
      seatCount: Number(row.seatCount),
    };
  }

  /**
   * Dừng lại và báo số vé bị ảnh hưởng nếu quản lý chưa xác nhận.
   *
   * @param affected Các suất sẽ bị hủy
   * @param isConfirmed Quản lý đã xem số liệu và đồng ý
   * @throws CustomException (409 CONFIRMATION_REQUIRED) Khi có suất bị ảnh hưởng mà chưa xác nhận
   */
  assertCancelConfirmed(
    affected: IAffectedShowtime[],
    isConfirmed: boolean | undefined,
  ): void {
    if (affected.length === 0 || isConfirmed) {
      return;
    }
    const seats = affected.reduce((sum, item) => sum + item.seatCount, 0);
    const orders = affected.reduce((sum, item) => sum + item.orderCount, 0);
    const orderText =
      orders > 0
        ? ` ${orders} đơn với ${seats} ghế đã đặt sẽ bị hủy, khách được gửi email và hoàn tiền.`
        : ' Chưa có khách đặt các suất này.';
    this.requireConfirmation(
      `Có ${affected.length} suất chiếu sắp tới sẽ bị hủy.${orderText} Suất đã hủy không mở lại được.`,
    );
  }

  /** Báo cho giao diện biết phải hỏi lại quản lý, kèm nội dung cần hỏi. */
  requireConfirmation(message: string): never {
    throw new CustomException(
      HttpStatus.CONFLICT,
      'CONFIRMATION_REQUIRED',
      message,
    );
  }

  /** Hủy suất trong cùng transaction với việc ngưng rạp, phòng hoặc phim. */
  async cancelInTransaction(
    manager: EntityManager,
    affected: IAffectedShowtime[],
  ): Promise<void> {
    if (affected.length === 0) {
      return;
    }
    await manager.update(
      Showtime,
      {
        id: In(affected.map((item) => item.id)),
        status: EShowtimeStatus.SCHEDULED,
      },
      { status: EShowtimeStatus.CANCELLED },
    );
  }

  /** Bắt đầu hủy đơn và hoàn tiền sau khi đã lưu; sót đơn nào thì tác vụ mỗi phút xử lý tiếp. */
  announceCancelled(affected: IAffectedShowtime[]): void {
    for (const { id } of affected) {
      this.eventEmitter.emit('showtime.cancelled', { showtimeId: id });
    }
    if (affected.length > 0) {
      this.logger.log(`Đã hủy ${affected.length} suất chiếu theo yêu cầu`);
    }
  }
}
