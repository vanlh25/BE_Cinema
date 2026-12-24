import { Injectable, Logger } from '@nestjs/common';
import { EventEmitter2, OnEvent } from '@nestjs/event-emitter';
import { Cron } from '@nestjs/schedule';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { Booking } from '../../booking/entities/booking.entity';
import { EBookingStatus } from '../../booking/enums/booking.enum';
import { ENotificationType } from '../../notification/enums/notification.enum';
import { RedisService } from '../../redis/redis.service';
import { EShowtimeStatus } from '../../showtime/enums/EShowTimeStatus.enum';
import { Ticket } from '../../ticket/entities/ticket.entity';
import { ETicketStatus } from '../../ticket/enums/ticket.enum';
import { User } from '../../users/entities/user.entity';
import { LOYALTY_EARN_RATE } from '../constants/loyalty.constants';
import { PaymentTransaction } from '../entities/payment-transaction.entity';
import { Payment } from '../entities/payment.entity';
import { EPaymentStatus, ERefundReason } from '../enums/payment.enum';
import { restoreBookingResources } from '../utils/restore-booking-resources';

// Số đơn tối đa xử lý trong một lượt quét để transaction không dồn quá lâu
const REFUND_SWEEP_BATCH_SIZE = 200;

@Injectable()
export class RefundService {
  private readonly logger = new Logger(RefundService.name);

  constructor(
    @InjectRepository(Booking)
    private readonly bookingRepository: Repository<Booking>,
    @InjectDataSource()
    private readonly dataSource: DataSource,
    private readonly redisService: RedisService,
    private readonly eventEmitter: EventEmitter2,
  ) {}

  @OnEvent('showtime.cancelled')
  async handleShowtimeCancelled(payload: { showtimeId: number }): Promise<void> {
    await this.refundCancelledShowtimes(payload.showtimeId);
  }

  /**
   * Hủy đơn và đánh dấu chờ hoàn tiền cho các suất chiếu đã hủy nhưng chưa kết thúc.
   * Chạy định kỳ để bắt cả suất do scheduler hủy và lần xử lý sự kiện bị lỗi giữa chừng.
   *
   * @param showtimeId Chỉ xử lý một suất; bỏ trống để quét toàn bộ
   */
  @Cron('*/1 * * * *')
  async refundCancelledShowtimes(showtimeId?: number): Promise<void> {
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
      .take(REFUND_SWEEP_BATCH_SIZE);
    // Cron truyền vào đối tượng ngày giờ nên chỉ lọc khi thật sự nhận được ID suất
    if (typeof showtimeId === 'number') {
      query.andWhere('booking.showtimeId = :showtimeId', { showtimeId });
    }

    for (const { id } of await query.getMany()) {
      try {
        await this.cancelBookingForShowtime(id);
      } catch (error) {
        this.logger.error(
          `Không thể hủy đơn #${id} của suất chiếu đã hủy`,
          error instanceof Error ? error.stack : undefined,
        );
      }
    }
  }

  private async cancelBookingForShowtime(bookingId: number): Promise<void> {
    const result = await this.dataSource.transaction(async (manager) => {
      const booking = await manager.findOne(Booking, {
        where: { id: bookingId },
        lock: { mode: 'pessimistic_write' },
      });
      if (
        !booking ||
        (booking.status !== EBookingStatus.PAID &&
          booking.status !== EBookingStatus.PENDING)
      ) {
        return null;
      }

      // Khách đã vào rạp thì không tự hoàn tiền, để quản lý xử lý thủ công
      const usedTickets = await manager.count(Ticket, {
        where: { bookingId, status: ETicketStatus.USED },
      });
      if (usedTickets > 0) {
        return null;
      }

      const wasPaid = booking.status === EBookingStatus.PAID;
      await manager.update(
        Booking,
        { id: bookingId },
        { status: EBookingStatus.CANCELLED },
      );
      await manager.update(
        Ticket,
        { bookingId },
        { status: ETicketStatus.CANCELLED },
      );
      await manager.update(
        Payment,
        { bookingId },
        {
          status: wasPaid
            ? EPaymentStatus.REFUND_PENDING
            : EPaymentStatus.FAILED,
        },
      );
      // Tiền trả qua cổng cũng chuyển sang chờ hoàn, nơi còn giữ mã giao dịch để đối soát
      await manager.update(
        PaymentTransaction,
        { bookingId, status: EPaymentStatus.SUCCESS },
        {
          status: EPaymentStatus.REFUND_PENDING,
          refundReason: ERefundReason.SHOWTIME_CANCELLED,
        },
      );
      const seatIds = await restoreBookingResources(manager, booking);

      // Thu lại điểm thưởng đã cộng khi đơn được thanh toán
      const earnedPoints = Math.floor(booking.totalAmount * LOYALTY_EARN_RATE);
      if (wasPaid && booking.userId && earnedPoints > 0) {
        await manager
          .createQueryBuilder()
          .update(User)
          .set({
            loyaltyPoints: () => 'GREATEST("loyaltyPoints" - :earnedPoints, 0)',
          })
          .where('id = :userId', { userId: booking.userId, earnedPoints })
          .execute();
      }

      return { booking, seatIds, wasPaid };
    });

    if (!result) {
      return;
    }

    const { booking, seatIds, wasPaid } = result;
    const holderId = booking.staffId ?? booking.userId;
    if (seatIds.length > 0 && holderId) {
      await this.redisService.releaseSeatsByOwner(
        booking.showtimeId,
        seatIds,
        holderId,
      );
    }
    this.logger.log(
      `Đã hủy đơn ${booking.bookingCode} do suất chiếu bị hủy${wasPaid ? ', chờ hoàn tiền' : ''}`,
    );
    this.notify(
      booking,
      'Suất chiếu bị hủy',
      wasPaid
        ? `Rất tiếc, suất chiếu của đơn ${booking.bookingCode} đã bị hủy. Tiền vé sẽ được hoàn lại cho bạn.`
        : `Rất tiếc, suất chiếu của đơn ${booking.bookingCode} đã bị hủy. Đơn chưa thanh toán đã được đóng.`,
    );
  }

  private notify(booking: Booking, subject: string, content: string): void {
    if (!booking.userId) {
      return;
    }
    this.eventEmitter.emit('notification.create', {
      userId: booking.userId,
      subject,
      content,
      type: ENotificationType.SYSTEM,
      link: '/booking-history',
    });
  }
}
