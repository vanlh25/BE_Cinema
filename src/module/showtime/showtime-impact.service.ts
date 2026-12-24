import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager, In, QueryFailedError } from 'typeorm';
import { CustomException } from '../../core/exceptions/custom.exception';
import {
  EBookingStatus,
  ESeatHoldStatus,
} from '../booking/enums/booking.enum';
import { Showtime } from './entities/showtime.entity';
import { EShowtimeStatus } from './enums/EShowTimeStatus.enum';

// Mã lỗi PostgreSQL khi vi phạm ràng buộc chống trùng phòng
const PG_EXCLUSION_VIOLATION = '23P01';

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

  /**
   * Tính lại giờ kết thúc các suất sắp tới khi phim đổi thời lượng. Giờ bắt đầu không đổi nên không ảnh hưởng khách.
   *
   * @throws CustomException (409) Khi phim dài hơn làm suất đè lên suất kế tiếp trong phòng
   */
  async applyDuration(
    manager: EntityManager,
    movieId: number,
    durationMinutes: number,
  ): Promise<void> {
    try {
      await manager.query(
        `UPDATE "showtimes" SET
           "movieEndTime" = "movieStartTime" + $2::int * interval '1 minute',
           "roomReleaseTime" = "movieStartTime" + ($2::int + "postMovieBufferMinutes") * interval '1 minute'
         WHERE "movieId" = $1 AND "status" = $3 AND "publicStartTime" > now()`,
        [movieId, durationMinutes, EShowtimeStatus.SCHEDULED],
      );
    } catch (error) {
      if (
        error instanceof QueryFailedError &&
        (error.driverError as { code?: string }).code === PG_EXCLUSION_VIOLATION
      ) {
        throw new CustomException(
          HttpStatus.CONFLICT,
          'DURATION_CONFLICT',
          'Thời lượng mới làm một số suất sắp tới đè lên suất kế tiếp trong phòng. Hãy dời các suất đó trước',
        );
      }
      throw error;
    }
  }

  /** Ngày khởi chiếu đổi thì nhãn "Chiếu sớm" của các suất sắp tới phải đúng theo ngày mới. */
  async refreshEarlyFlags(
    manager: EntityManager,
    movieId: number,
    releaseStart: Date,
  ): Promise<void> {
    await manager.query(
      `UPDATE "showtimes" SET "isEarlyScreening" = ("publicStartTime" < $2)
       WHERE "movieId" = $1 AND "status" = $3 AND "isEarlyScreening" <> ("publicStartTime" < $2)`,
      [movieId, releaseStart, EShowtimeStatus.SCHEDULED],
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
