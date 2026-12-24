import { Injectable, Logger } from '@nestjs/common';
import { EventEmitter2, OnEvent } from '@nestjs/event-emitter';
import { Cron } from '@nestjs/schedule';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, Repository } from 'typeorm';
import {
  canEarnPoints,
  getBookingContact,
  getSeatLockOwner,
} from '../../booking/utils/booking-owner';
import { Booking } from '../../booking/entities/booking.entity';
import { EBookingStatus } from '../../booking/enums/booking.enum';
import { MailService } from '../../mails/mail.service';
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
import { formatVietnamTime } from '../utils/format-vietnam-time';
import { openRefund } from '../utils/open-refund';
import { restoreBookingResources } from '../utils/restore-booking-resources';
import { PaymentSettlementService } from './payment-settlement.service';

// Số đơn tối đa xử lý trong một lượt quét để transaction không dồn quá lâu
const REFUND_SWEEP_BATCH_SIZE = 200;

export interface IClosedBooking {
  booking: Booking;
  seatIds: number[];
  wasPaid: boolean;
}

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
    private readonly settlementService: PaymentSettlementService,
    private readonly mailService: MailService,
  ) {}

  @OnEvent('showtime.cancelled')
  async handleShowtimeCancelled(payload: {
    showtimeId: number;
  }): Promise<void> {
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
    const closed = await this.dataSource.transaction(async (manager) => {
      const booking = await manager.findOne(Booking, {
        where: { id: bookingId },
        lock: { mode: 'pessimistic_write' },
      });
      // Tác vụ định kỳ và sự kiện có thể cùng xử lý một đơn, lần sau bỏ qua
      if (
        !booking ||
        (booking.status !== EBookingStatus.PAID &&
          booking.status !== EBookingStatus.PENDING)
      ) {
        return null;
      }
      return this.closeBooking(
        manager,
        booking,
        ERefundReason.SHOWTIME_CANCELLED,
      );
    });
    if (!closed) {
      return;
    }

    await this.releaseClosedSeats(closed);
    const { booking, wasPaid } = closed;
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
    if (wasPaid) {
      await this.emailCancelled(booking.id);
    }
  }

  /**
   * Đóng một đơn vì lý do từ phía rạp: hủy vé, trả tài nguyên và mở khoản hoàn cho toàn bộ số tiền đã trả.
   * Phải gọi trong transaction đang khóa đơn.
   *
   * @param manager EntityManager của transaction
   * @param booking Đơn đang ở trạng thái PAID hoặc PENDING, đã được khóa
   * @param reason Lý do hoàn tiền
   */
  async closeBooking(
    manager: EntityManager,
    booking: Booking,
    reason: ERefundReason,
  ): Promise<IClosedBooking> {
    const bookingId = booking.id;
    const wasPaid = booking.status === EBookingStatus.PAID;

    // Bước 1: Hủy đơn và vé; vé đã soát giữ nguyên trạng thái để còn lịch sử soát vé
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

    // Bước 2: Mở khoản hoàn cho số tiền khách đã trả
    if (wasPaid) {
      await this.refundPaidMoney(manager, booking, reason);
    } else {
      await manager.update(
        Payment,
        { bookingId, status: EPaymentStatus.PENDING_PAYMENT },
        { status: EPaymentStatus.FAILED },
      );
    }

    // Bước 3: Trả ghế, điểm đã dùng, lượt mã giảm giá, kho bắp nước và thu lại điểm thưởng
    const seatIds = await restoreBookingResources(manager, booking);
    const earnedPoints = Math.floor(booking.totalAmount * LOYALTY_EARN_RATE);
    if (wasPaid && canEarnPoints(booking) && earnedPoints > 0) {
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
  }

  /** Mở lại ghế cho người khác sau khi transaction đóng đơn đã lưu xong. */
  async releaseClosedSeats({
    booking,
    seatIds,
  }: IClosedBooking): Promise<void> {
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

  private async refundPaidMoney(
    manager: EntityManager,
    booking: Booking,
    reason: ERefundReason,
  ): Promise<void> {
    const bookingId = booking.id;
    const [payment, transaction] = await Promise.all([
      manager.findOne(Payment, { where: { bookingId } }),
      manager.findOne(PaymentTransaction, {
        where: { bookingId, status: EPaymentStatus.SUCCESS },
      }),
    ]);
    if (transaction) {
      await manager.update(
        PaymentTransaction,
        { id: transaction.id },
        { status: EPaymentStatus.REFUND_PENDING, refundReason: reason },
      );
    }
    if (!payment) {
      return;
    }
    await openRefund(manager, {
      bookingId,
      paymentTransactionId: transaction?.id ?? null,
      method: payment.method,
      amount: booking.totalAmount,
      reason,
      paymentCode:
        transaction?.gatewayTransactionCode ?? payment.transactionCode,
    });
    await manager.update(
      Payment,
      { id: payment.id },
      {
        // Đơn 0 đồng không còn khoản nào phải trả
        status:
          booking.totalAmount > 0
            ? EPaymentStatus.REFUND_PENDING
            : EPaymentStatus.REFUNDED,
      },
    );
  }

  private async emailCancelled(bookingId: number): Promise<void> {
    try {
      const booking = await this.bookingRepository.findOne({
        where: { id: bookingId },
        relations: [
          'user',
          'showtime',
          'showtime.movie',
          'showtime.room',
          'showtime.room.cinema',
        ],
      });
      const contact = booking && getBookingContact(booking);
      if (!booking || !contact) {
        return;
      }
      const hasMoney = booking.totalAmount > 0;
      await this.mailService.sendNoticeEmail({
        toEmail: contact.email,
        customerName: contact.name,
        subject: `Suất chiếu bị hủy - đơn ${booking.bookingCode}`,
        paragraphs: [
          'Rất tiếc, suất chiếu bạn đã mua vé đã bị hủy. Vé trong đơn không còn hiệu lực.',
          hasMoney
            ? 'Bạn không cần làm gì thêm. Chúng tôi sẽ hoàn toàn bộ số tiền bạn đã trả và gửi email khi hoàn xong.'
            : 'Điểm và mã giảm giá đã dùng cho đơn này đã được trả lại tài khoản của bạn.',
        ],
        details: [
          ['Mã đơn', booking.bookingCode],
          ['Phim', booking.showtime.movie.title],
          ['Rạp', booking.showtime.room.cinema.name],
          ['Giờ chiếu', formatVietnamTime(booking.showtime.publicStartTime)],
          ...(hasMoney
            ? ([
                [
                  'Số tiền sẽ hoàn',
                  `${booking.totalAmount.toLocaleString('vi-VN')} đ`,
                ],
              ] as Array<[string, string]>)
            : []),
        ],
      });
    } catch (error) {
      this.logger.error(
        `Không gửi được email hủy suất cho đơn #${bookingId}`,
        error instanceof Error ? error.stack : undefined,
      );
    }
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
