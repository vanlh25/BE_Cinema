import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, Repository } from 'typeorm';
import { CustomException } from '../../../core/exceptions/custom.exception';
import {
  canEarnPoints,
  getBookingContact,
  getBookingPath,
  getSeatLockOwner,
} from '../../booking/utils/booking-owner';
import { Booking } from '../../booking/entities/booking.entity';
import { SeatHold } from '../../booking/entities/seat-hold.entity';
import {
  EBookingStatus,
  ESeatHoldStatus,
} from '../../booking/enums/booking.enum';
import {
  AUDIENCE_LABELS,
  EAudienceType,
} from '../../pricing/enums/pricing.enum';
import { SeatGateway } from '../../booking/seat.gateway';
import { MailService } from '../../mails/mail.service';
import { ENotificationType } from '../../notification/enums/notification.enum';
import { RedisService } from '../../redis/redis.service';
import { Ticket } from '../../ticket/entities/ticket.entity';
import { TicketService } from '../../ticket/ticket.service';
import { User } from '../../users/entities/user.entity';
import { LOYALTY_EARN_RATE } from '../constants/loyalty.constants';
import { PaymentTransaction } from '../entities/payment-transaction.entity';
import { Payment } from '../entities/payment.entity';
import {
  EPaymentChannel,
  EPaymentMethod,
  EPaymentStatus,
  ERefundReason,
} from '../enums/payment.enum';
import { openRefund } from '../utils/open-refund';
import { restoreBookingResources } from '../utils/restore-booking-resources';

// Kết quả ghi nhận một khoản tiền cổng báo đã thu
export enum ESettlement {
  CONFIRMED = 'CONFIRMED',
  REFUND_PENDING = 'REFUND_PENDING',
  ALREADY_SETTLED = 'ALREADY_SETTLED',
}

interface IPaidOrder {
  booking: Booking;
  tickets: Ticket[];
  pointsEarned: number;
}

const REFUND_MESSAGES: Record<ERefundReason, (code: string) => string> = {
  [ERefundReason.DUPLICATE_PAYMENT]: (code) =>
    `Đơn ${code} đã được thanh toán trước đó. Khoản tiền trả thêm sẽ được hoàn lại cho bạn.`,
  [ERefundReason.LATE_PAYMENT]: (code) =>
    `Chúng tôi nhận được tiền cho đơn ${code} sau khi đơn đã đóng. Số tiền sẽ được hoàn lại cho bạn.`,
  [ERefundReason.AMOUNT_MISMATCH]: (code) =>
    `Số tiền bạn vừa trả không khớp với tổng tiền của đơn ${code}. Khoản này sẽ được hoàn lại cho bạn.`,
  [ERefundReason.SHOWTIME_CANCELLED]: (code) =>
    `Suất chiếu của đơn ${code} đã bị hủy. Tiền vé sẽ được hoàn lại cho bạn.`,
  [ERefundReason.SCHEDULE_CHANGED]: (code) =>
    `Tiền vé của đơn ${code} sẽ được hoàn lại cho bạn.`,
};

/**
 * Nơi duy nhất được phép đổi trạng thái đơn theo kết quả thanh toán.
 * IPN, trang quay về và tác vụ định kỳ đều đi qua đây nên cùng một khoản tiền chỉ được ghi nhận một lần.
 */
@Injectable()
export class PaymentSettlementService {
  private readonly logger = new Logger(PaymentSettlementService.name);

  constructor(
    @InjectRepository(Booking)
    private readonly bookingRepository: Repository<Booking>,
    @InjectRepository(SeatHold)
    private readonly seatHoldRepository: Repository<SeatHold>,
    @InjectDataSource()
    private readonly dataSource: DataSource,
    private readonly ticketService: TicketService,
    private readonly redisService: RedisService,
    private readonly seatGateway: SeatGateway,
    private readonly eventEmitter: EventEmitter2,
    private readonly mailService: MailService,
  ) {}

  /**
   * Ghi nhận khoản tiền cổng đã thu: xuất vé nếu khớp đơn, ngược lại đưa vào chờ hoàn tiền.
   *
   * @param transactionId Lần thanh toán nhận được tiền
   * @param receivedAmount Số tiền VND cổng báo; null khi không xác định được
   * @param gatewayTransactionCode Mã giao dịch của cổng
   * @returns Cách khoản tiền đã được xử lý
   */
  async settlePaidTransaction(
    transactionId: number,
    receivedAmount: number | null,
    gatewayTransactionCode: string | null,
  ): Promise<ESettlement> {
    const outcome = await this.dataSource.transaction(async (manager) => {
      // Bước 1: Khóa đơn trước rồi mới đọc lần thanh toán để hai callback song song phải xếp hàng
      const found = await manager.findOne(PaymentTransaction, {
        where: { id: transactionId },
      });
      const booking =
        found && (await this.lockBooking(manager, found.bookingId));
      const transaction = await manager.findOne(PaymentTransaction, {
        where: { id: transactionId },
      });
      if (!booking || !transaction) {
        throw new CustomException(
          HttpStatus.NOT_FOUND,
          'PAYMENT_NOT_FOUND',
          'Không tìm thấy giao dịch thanh toán',
        );
      }
      if (
        transaction.status === EPaymentStatus.SUCCESS ||
        transaction.status === EPaymentStatus.REFUND_PENDING ||
        transaction.status === EPaymentStatus.REFUNDED
      ) {
        return { settlement: ESettlement.ALREADY_SETTLED } as const;
      }

      // Bước 2: Lưu dấu vết khoản tiền dù kết quả là xuất vé hay hoàn lại
      const refundReason = this.findRefundReason(
        booking,
        transaction,
        receivedAmount,
      );
      const paidAt = new Date();
      await manager.update(
        PaymentTransaction,
        { id: transaction.id },
        {
          status: refundReason
            ? EPaymentStatus.REFUND_PENDING
            : EPaymentStatus.SUCCESS,
          refundReason,
          receivedAmount,
          gatewayTransactionCode,
          paidAt,
        },
      );

      // Bước 3: Tiền không dùng được cho đơn thì chỉ ghi nhận chờ hoàn, không động tới vé
      if (refundReason) {
        await openRefund(manager, {
          bookingId: booking.id,
          paymentTransactionId: transaction.id,
          method: transaction.method,
          // Cổng không cho biết số thực nhận thì tạm ghi số tiền của link, quản lý đối chiếu lại
          amount: receivedAmount || transaction.amount,
          reason: refundReason,
          paymentCode: gatewayTransactionCode,
        });
        await this.markSummaryForRefund(
          manager,
          booking,
          transaction,
          receivedAmount,
          gatewayTransactionCode,
        );
        return {
          settlement: ESettlement.REFUND_PENDING,
          booking,
          refundReason,
          method: transaction.method,
        } as const;
      }

      // Bước 4: Tiền khớp đơn thì chốt PAID và xuất vé trong cùng transaction
      const paidOrder = await this.completeBooking(
        manager,
        booking,
        transaction.method,
        gatewayTransactionCode ?? transaction.gatewayOrderCode,
        EPaymentChannel.ONLINE,
      );
      return { settlement: ESettlement.CONFIRMED, paidOrder } as const;
    });

    if (outcome.settlement === ESettlement.CONFIRMED) {
      await this.runAfterPaid(outcome.paidOrder);
    }
    if (outcome.settlement === ESettlement.REFUND_PENDING) {
      const { booking, refundReason, method } = outcome;
      this.logger.error(
        `Cần hoàn tiền: đơn ${booking.bookingCode} nhận tiền qua ${method}, lý do ${refundReason}`,
      );
      this.notify(
        booking.userId,
        'Thanh toán cần hoàn tiền',
        REFUND_MESSAGES[refundReason](booking.bookingCode),
        ENotificationType.SYSTEM,
      );
    }
    return outcome.settlement;
  }

  /**
   * Chốt đơn không qua cổng: đơn 0 đồng hoặc thu tiền mặt tại quầy.
   *
   * @param bookingId Đơn đang chờ thanh toán
   * @param method Phương thức ghi vào hóa đơn
   * @param transactionCode Mã nội bộ của lần thu tiền
   * @param channel Kênh bán
   * @param expectedAmount Số tiền nhân viên hoặc khách đã thấy khi xác nhận
   * @throws CustomException (409) Khi đơn đã đổi trạng thái hoặc đổi số tiền trong lúc xác nhận
   */
  async confirmDirectPayment(
    bookingId: number,
    method: EPaymentMethod,
    transactionCode: string,
    channel: EPaymentChannel,
    expectedAmount: number,
  ): Promise<void> {
    const paidOrder = await this.dataSource.transaction(async (manager) => {
      const booking = await this.lockBooking(manager, bookingId);
      // Bấm xác nhận hai lần: lần sau coi như thành công
      if (booking?.status === EBookingStatus.PAID) {
        return null;
      }
      if (
        booking?.status !== EBookingStatus.PENDING ||
        booking.totalAmount !== expectedAmount
      ) {
        throw new CustomException(
          HttpStatus.CONFLICT,
          'BOOKING_CHANGED',
          'Đơn vừa thay đổi, vui lòng tải lại đơn trước khi thanh toán',
        );
      }
      return this.completeBooking(
        manager,
        booking,
        method,
        transactionCode,
        channel,
      );
    });
    if (paidOrder) {
      await this.runAfterPaid(paidOrder);
    }
  }

  /**
   * Đánh dấu một lần thanh toán không thành công. Đơn và ghế vẫn giữ nguyên
   * để khách chọn cách thanh toán khác cho tới khi hết hạn.
   */
  async markAttemptFailed(transactionId: number): Promise<void> {
    await this.dataSource.transaction(async (manager) => {
      const found = await manager.findOne(PaymentTransaction, {
        where: { id: transactionId },
      });
      if (!found) {
        return;
      }
      await this.lockBooking(manager, found.bookingId);
      const result = await manager.update(
        PaymentTransaction,
        { id: transactionId, status: EPaymentStatus.PENDING_PAYMENT },
        { status: EPaymentStatus.FAILED },
      );
      if (!result.affected) {
        return;
      }

      // Khách có thể đã chuyển sang link khác: chỉ báo lỗi khi đơn đang dùng đúng link này
      if (found.payUrl) {
        await manager.update(
          Payment,
          {
            bookingId: found.bookingId,
            status: EPaymentStatus.PENDING_PAYMENT,
            payUrl: found.payUrl,
          },
          { status: EPaymentStatus.FAILED },
        );
      }
    });
  }

  /**
   * Đóng đơn quá hạn: trả ghế, điểm, lượt mã giảm giá và tồn kho bắp nước.
   *
   * @returns true nếu chính lần gọi này đã đóng đơn
   */
  async expireBooking(bookingId: number): Promise<boolean> {
    const expired = await this.dataSource.transaction(async (manager) => {
      const booking = await this.lockBooking(manager, bookingId);
      // Chỉ xử lý đúng 1 lần khi đơn còn chờ, tránh ghi đè đơn đã trả và hoàn trùng điểm/kho
      if (booking?.status !== EBookingStatus.PENDING) {
        return null;
      }
      await manager.update(
        Booking,
        { id: bookingId },
        { status: EBookingStatus.EXPIRED },
      );
      await manager.update(
        Payment,
        { bookingId, status: EPaymentStatus.PENDING_PAYMENT },
        { status: EPaymentStatus.FAILED },
      );
      const seatIds = await restoreBookingResources(manager, booking);
      return { booking, seatIds };
    });
    if (!expired) {
      return false;
    }

    const { booking, seatIds } = expired;
    await this.releaseSeats(booking, seatIds);
    const pointsText =
      booking.pointsUsed > 0
        ? ` Điểm tích lũy đã được hoàn trả (${booking.pointsUsed.toLocaleString('vi-VN')} điểm).`
        : '';
    this.notify(
      booking.userId,
      'Đơn hàng hết hạn',
      `Đơn hàng ${booking.bookingCode} đã bị hủy do quá thời gian thanh toán. Vui lòng đặt lại vé.${pointsText}`,
      ENotificationType.PAYMENT_FAILED,
    );
    return true;
  }

  /** Gửi sơ đồ ghế mới nhất tới mọi người đang xem suất chiếu. */
  async broadcastSeatUpdate(showtimeId: number): Promise<void> {
    const heldSeatIds = await this.redisService.getHeldSeatIds(showtimeId);
    const confirmedHolds = await this.seatHoldRepository.find({
      where: { showtimeId, status: ESeatHoldStatus.CONFIRMED },
      select: ['seatId'],
    });
    this.seatGateway.emitSeatUpdate(
      showtimeId,
      heldSeatIds,
      confirmedHolds.map((hold) => hold.seatId),
    );
  }

  // ─── PRIVATE HELPERS ──────────────────────────────────────────────────

  private lockBooking(
    manager: EntityManager,
    bookingId: number,
  ): Promise<Booking | null> {
    return manager.findOne(Booking, {
      where: { id: bookingId },
      lock: { mode: 'pessimistic_write' },
    });
  }

  /** Tìm lý do khiến khoản tiền không dùng được cho đơn; null nghĩa là tiền hợp lệ. */
  private findRefundReason(
    booking: Booking,
    transaction: PaymentTransaction,
    receivedAmount: number | null,
  ): ERefundReason | null {
    if (booking.status === EBookingStatus.PAID) {
      return ERefundReason.DUPLICATE_PAYMENT;
    }
    if (booking.status !== EBookingStatus.PENDING) {
      return ERefundReason.LATE_PAYMENT;
    }
    // Vế sau bắt trường hợp khách đổi bắp nước rồi quay lại trả bằng link cũ
    if (
      receivedAmount !== transaction.amount ||
      transaction.amount !== booking.totalAmount
    ) {
      return ERefundReason.AMOUNT_MISMATCH;
    }
    return null;
  }

  /** Đơn đã đóng thì phần thanh toán tổng hợp cũng phải cho thấy còn tiền cần hoàn. */
  private async markSummaryForRefund(
    manager: EntityManager,
    booking: Booking,
    transaction: PaymentTransaction,
    receivedAmount: number | null,
    gatewayTransactionCode: string | null,
  ): Promise<void> {
    // Đơn đã trả hoặc còn chờ trả giữ nguyên phần tổng hợp, khoản thừa đã nằm ở lần thanh toán
    if (
      booking.status === EBookingStatus.PAID ||
      booking.status === EBookingStatus.PENDING
    ) {
      return;
    }
    const summary = await manager.findOne(Payment, {
      where: { bookingId: booking.id },
    });
    // Khoản đã hoàn trước đó giữ nguyên, khoản mới nằm ở danh sách hoàn tiền
    if (
      !summary ||
      summary.status === EPaymentStatus.REFUND_PENDING ||
      summary.status === EPaymentStatus.REFUNDED
    ) {
      return;
    }
    await manager.update(
      Payment,
      { id: summary.id },
      {
        status: EPaymentStatus.REFUND_PENDING,
        method: transaction.method,
        amount: receivedAmount ?? transaction.amount,
        transactionCode: `TXN-${gatewayTransactionCode ?? transaction.gatewayOrderCode}`,
        paymentDate: new Date(),
      },
    );
  }

  /** Chuyển đơn đã khóa sang PAID, xuất vé và cộng điểm; phải gọi bên trong transaction. */
  private async completeBooking(
    manager: EntityManager,
    booking: Booking,
    method: EPaymentMethod,
    transactionCode: string,
    channel: EPaymentChannel,
  ): Promise<IPaidOrder> {
    // Bước 1: Cập nhật trạng thái đơn và phần thanh toán tổng hợp
    await manager.update(
      Booking,
      { id: booking.id },
      { status: EBookingStatus.PAID },
    );
    const receipt = {
      status: EPaymentStatus.SUCCESS,
      method,
      channel,
      amount: booking.totalAmount,
      transactionCode: `TXN-${transactionCode}-${Date.now().toString(36).toUpperCase()}`,
      paymentDate: new Date(),
    };
    const summary = await manager.findOne(Payment, {
      where: { bookingId: booking.id },
    });
    if (summary) {
      await manager.update(Payment, { id: summary.id }, receipt);
    } else {
      await manager.save(
        Payment,
        manager.create(Payment, { ...receipt, bookingId: booking.id }),
      );
    }

    // Bước 2: Xuất vé ngay trong transaction để đơn đã trả tiền luôn có vé
    const tickets = await this.ticketService.generateTicketsWithManager(
      manager,
      booking,
    );

    // Bước 3: Cộng điểm tích lũy, tên cột phải để trong ngoặc kép theo PostgreSQL
    const pointsEarned = canEarnPoints(booking)
      ? Math.floor(booking.totalAmount * LOYALTY_EARN_RATE)
      : 0;
    if (pointsEarned > 0) {
      await manager
        .createQueryBuilder()
        .update(User)
        .set({ loyaltyPoints: () => '"loyaltyPoints" + :pointsEarned' })
        .where('id = :userId', { userId: booking.userId, pointsEarned })
        .execute();
    }
    return { booking, tickets, pointsEarned };
  }

  /** Việc làm sau khi tiền và vé đã lưu an toàn; lỗi ở đây không được làm hỏng kết quả thanh toán. */
  private async runAfterPaid(paidOrder: IPaidOrder): Promise<void> {
    const { booking, tickets, pointsEarned } = paidOrder;
    await this.releaseSeats(
      booking,
      tickets.map((ticket) => ticket.seatId),
    );

    const pointsText =
      pointsEarned > 0
        ? ` Bạn được cộng +${pointsEarned.toLocaleString('vi-VN')} điểm tích lũy!`
        : '';
    this.notify(
      booking.userId,
      'Thanh toán thành công',
      `Đơn hàng ${booking.bookingCode} đã thanh toán thành công. Vé điện tử kèm mã QR đã sẵn sàng.${pointsText}`,
      ENotificationType.TICKET_CONFIRM,
    );
    // Không chờ gửi email vì khách đang đứng ở trang quay về từ cổng
    void this.sendTicketEmail(booking.id, tickets);
  }

  private async sendTicketEmail(
    bookingId: number,
    tickets: Ticket[],
  ): Promise<void> {
    try {
      const booking = await this.bookingRepository.findOne({
        where: { id: bookingId },
        relations: [
          'showtime',
          'showtime.movie',
          'showtime.room',
          'showtime.room.cinema',
          'user',
        ],
      });
      const contact = booking && getBookingContact(booking);
      if (!booking || !contact || tickets.length === 0) {
        return;
      }
      const emailTickets = tickets
        .filter((t): t is Ticket & { qrCode: string } => Boolean(t.qrCode))
        .map((t) => ({
          qrCode: t.qrCode,
          seatLabel: t.seat
            ? t.seat.label || `${t.seat.row}${t.seat.number}`
            : `#${t.seatId}`,
          audienceLabel:
            t.audienceType === EAudienceType.ADULT
              ? null
              : AUDIENCE_LABELS[t.audienceType],
        }));

      await this.mailService.sendBookingConfirmationEmail({
        toEmail: contact.email,
        customerName: contact.name,
        orderPath: getBookingPath(booking),
        bookingCode: booking.bookingCode,
        movieTitle: booking.showtime?.movie?.title ?? 'Phim',
        cinemaName: booking.showtime?.room?.cinema?.name ?? 'Rạp chiếu',
        roomName: booking.showtime?.room?.name ?? 'Phòng chiếu',
        showtimeStart: booking.showtime?.publicStartTime ?? new Date(),
        seatLabels: emailTickets.map((t) => t.seatLabel),
        totalAmount: booking.totalAmount,
        tickets: emailTickets,
      });
    } catch (error) {
      this.logger.error(
        `Không gửi được email vé cho đơn #${bookingId}`,
        error instanceof Error ? error.stack : undefined,
      );
    }
  }

  /** Nhả khóa ghế trên Redis đúng chủ giữ rồi cập nhật sơ đồ ghế. */
  private async releaseSeats(
    booking: Booking,
    seatIds: number[],
  ): Promise<void> {
    try {
      const holderId = getSeatLockOwner(booking);
      if (seatIds.length > 0 && holderId) {
        await this.redisService.releaseSeatsByOwner(
          booking.showtimeId,
          seatIds,
          holderId,
        );
      }
      await this.broadcastSeatUpdate(booking.showtimeId);
    } catch (error) {
      // Khóa Redis tự hết hạn sau vài phút nên không cần làm hỏng giao dịch đã lưu
      this.logger.error(
        `Không nhả được ghế của đơn ${booking.bookingCode}`,
        error instanceof Error ? error.stack : undefined,
      );
    }
  }

  private notify(
    userId: number | null,
    subject: string,
    content: string,
    type: ENotificationType,
  ): void {
    if (!userId) {
      return;
    }
    this.eventEmitter.emit('notification.create', {
      userId,
      subject,
      content,
      type,
      link: '/booking-history',
    });
  }
}
