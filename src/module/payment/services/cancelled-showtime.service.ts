import { Injectable, Logger } from '@nestjs/common';
import { EventEmitter2, OnEvent } from '@nestjs/event-emitter';
import { Cron } from '@nestjs/schedule';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, Repository } from 'typeorm';
import { Booking } from '../../booking/entities/booking.entity';
import { EBookingStatus } from '../../booking/enums/booking.enum';
import { getSeatLockOwner } from '../../booking/utils/booking-owner';
import { EPointChange } from '../../loyalty/enums/loyalty.enum';
import { changePoints } from '../../loyalty/utils/change-points';
import { ENotificationType } from '../../notification/enums/notification.enum';
import { RedisService } from '../../redis/redis.service';
import { EShowtimeStatus } from '../../showtime/enums/EShowTimeStatus.enum';
import { Ticket } from '../../ticket/entities/ticket.entity';
import { ETicketStatus } from '../../ticket/enums/ticket.enum';
import { Payment } from '../entities/payment.entity';
import { EPaymentStatus } from '../enums/payment.enum';
import { restoreBookingResources } from '../utils/restore-booking-resources';
import { PaymentSettlementService } from './payment-settlement.service';

// Số đơn tối đa xử lý mỗi lượt quét để tránh giữ transaction quá lâu
const CANCEL_SWEEP_BATCH_SIZE = 200;

export interface IShowtimeCancelledPayload {
  showtimeId: number;
  movieTitle?: string;
}

interface IClosedBookingResult {
  booking: Booking;
  seatIds: number[];
  wasPaid: boolean;
}

/**
 * Tự động đóng các đơn đặt vé (PAID/PENDING), hủy vé, hoàn ghế/tồn kho/điểm đã dùng
 * và thu hồi điểm thưởng khi suất chiếu bị hủy (không hoàn tiền, không gửi email).
 */
@Injectable()
export class CancelledShowtimeService {
  private readonly logger = new Logger(CancelledShowtimeService.name);

  constructor(
    @InjectRepository(Booking)
    private readonly bookingRepository: Repository<Booking>,
    @InjectDataSource()
    private readonly dataSource: DataSource,
    private readonly redisService: RedisService,
    private readonly eventEmitter: EventEmitter2,
    private readonly settlementService: PaymentSettlementService,
  ) {}

  @OnEvent('showtime.cancelled')
  async handleShowtimeCancelled(
    payload: IShowtimeCancelledPayload,
  ): Promise<void> {
    await this.cancelBookingsForCancelledShowtimes(
      payload.showtimeId,
      payload.movieTitle,
    );
  }

  /**
   * Đóng các đơn còn mở (PAID hoặc PENDING) thuộc suất chiếu đã bị hủy nhưng chưa kết thúc.
   * Quét định kỳ mỗi phút để bắt sót trong trường hợp sự kiện bị gián đoạn khi server khởi động lại.
   *
   * @param showtimeId Chỉ xử lý một suất cụ thể; bỏ trống để quét toàn bộ
   * @param movieTitle Tên phim dùng cho nội dung thông báo trong ứng dụng (nếu có)
   */
  @Cron('*/1 * * * *')
  async cancelBookingsForCancelledShowtimes(
    showtimeId?: number,
    movieTitle?: string,
  ): Promise<void> {
    const query = this.bookingRepository
      .createQueryBuilder('booking')
      .innerJoin('booking.showtime', 'showtime')
      .select(['booking.id'])
      .where('booking.status IN (:...statuses)', {
        statuses: [EBookingStatus.PAID, EBookingStatus.PENDING],
      })
      .andWhere('showtime.status = :cancelled', {
        cancelled: EShowtimeStatus.CANCELLED,
      })
      .andWhere('showtime.roomReleaseTime > :now', { now: new Date() })
      .take(CANCEL_SWEEP_BATCH_SIZE);

    // Cron có thể truyền giá trị thời gian vào tham số đầu nên chỉ lọc khi đúng là number
    if (typeof showtimeId === 'number') {
      query.andWhere('booking.showtimeId = :showtimeId', { showtimeId });
    }

    for (const { id } of await query.getMany()) {
      try {
        await this.cancelBookingForShowtime(id, movieTitle);
      } catch (error) {
        this.logger.error(
          `Không thể đóng đơn #${id} của suất chiếu đã hủy`,
          error instanceof Error ? error.stack : undefined,
        );
      }
    }
  }

  private async cancelBookingForShowtime(
    bookingId: number,
    movieTitle?: string,
  ): Promise<void> {
    const closed = await this.dataSource.transaction(async (manager) => {
      const booking = await manager.findOne(Booking, {
        where: { id: bookingId },
        lock: { mode: 'pessimistic_write' },
      });
      // Sự kiện và cron có thể chạy song song trên cùng một đơn, lượt sau bỏ qua an toàn
      if (
        !booking ||
        (booking.status !== EBookingStatus.PAID &&
          booking.status !== EBookingStatus.PENDING)
      ) {
        return null;
      }
      return this.closeBookingInTransaction(manager, booking);
    });

    if (!closed) {
      return;
    }

    await this.releaseClosedSeats(closed);
    const { booking, wasPaid } = closed;
    this.logger.log(
      `Đã đóng đơn ${booking.bookingCode} (${wasPaid ? 'PAID' : 'PENDING'} -> CANCELLED) do suất chiếu bị hủy`,
    );
    this.notifyCustomer(booking, wasPaid, movieTitle);
  }

  private async closeBookingInTransaction(
    manager: EntityManager,
    booking: Booking,
  ): Promise<IClosedBookingResult> {
    const bookingId = booking.id;
    const wasPaid = booking.status === EBookingStatus.PAID;

    // Bước 1: Đóng đơn và hủy các vé còn hiệu lực (giữ nguyên vé đã soát để bảo toàn lịch sử)
    await manager.update(
      Booking,
      { id: bookingId },
      { status: EBookingStatus.CANCELLED },
    );
    await manager.update(
      Ticket,
      { bookingId, status: ETicketStatus.ACTIVE },
      { status: ETicketStatus.CANCELLED },
    );

    if (!wasPaid) {
      await manager.update(
        Payment,
        { bookingId, status: EPaymentStatus.PENDING_PAYMENT },
        { status: EPaymentStatus.FAILED },
      );
    }

    // Bước 2: Trả lại ghế, điểm đã dùng, lượt mã khuyến mãi và tồn kho bắp nước chưa giao
    const seatIds = await restoreBookingResources(manager, booking);

    // Bước 3: Thu hồi điểm thưởng đã cộng của đơn đã thanh toán
    if (wasPaid && booking.userId && booking.pointsEarned > 0) {
      await changePoints(manager, {
        userId: booking.userId,
        bookingId,
        type: EPointChange.REVOKED,
        amount: -booking.pointsEarned,
      });
    }

    return { booking, seatIds, wasPaid };
  }

  private async releaseClosedSeats({
    booking,
    seatIds,
  }: IClosedBookingResult): Promise<void> {
    const holderId = getSeatLockOwner(booking);
    if (seatIds.length > 0 && holderId) {
      await this.redisService.releaseSeatsByOwner(
        booking.showtimeId,
        seatIds,
        holderId,
      );
    }
    await this.settlementService.broadcastSeatUpdate(booking.showtimeId);
  }

  private notifyCustomer(
    booking: Booking,
    wasPaid: boolean,
    movieTitle?: string,
  ): void {
    if (!booking.userId) {
      return;
    }
    const movieLabel = movieTitle ? ` phim "${movieTitle}"` : '';
    const content = wasPaid
      ? `Rất tiếc, suất chiếu${movieLabel} của đơn hàng ${booking.bookingCode} đã bị hủy. Đơn đã được đóng và các điểm ưu đãi đã dùng được hoàn lại; vui lòng liên hệ rạp để được hỗ trợ.`
      : `Rất tiếc, suất chiếu${movieLabel} của đơn hàng ${booking.bookingCode} đã bị hủy. Đơn chưa thanh toán đã được đóng tự động.`;
    this.eventEmitter.emit('notification.create', {
      userId: booking.userId,
      subject: 'Suất chiếu bị hủy',
      content,
      type: ENotificationType.SYSTEM,
      link: '/booking-history',
    });
  }
}
