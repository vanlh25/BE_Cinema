import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { InjectRepository } from '@nestjs/typeorm';
import { randomUUID } from 'crypto';
import { In, LessThan, Repository } from 'typeorm';
import { Booking } from '../../booking/entities/booking.entity';
import { SeatHold } from '../../booking/entities/seat-hold.entity';
import {
  EBookingStatus,
  ESeatHoldStatus,
} from '../../booking/enums/booking.enum';
import { RedisService } from '../../redis/redis.service';
import { PaymentTransaction } from '../entities/payment-transaction.entity';
import {
  EGatewayState,
  EPaymentMethod,
  EPaymentStatus,
} from '../enums/payment.enum';
import {
  IGatewayResult,
  unpaidResult,
} from '../interfaces/gateway-result.interface';
import { MomoService } from './momo.service';
import { PaymentSettlementService } from './payment-settlement.service';
import { PaypalService } from './paypal.service';
import { StripeService } from './stripe.service';
import { VnpayService } from './vnpay.service';

const EXPIRE_CRON_LOCK_KEY = 'cron:expire-overdue-bookings';
const RECONCILE_CRON_LOCK_KEY = 'cron:reconcile-payments';
const CRON_LOCK_TTL_SECONDS = 50;
// Dừng nhận việc mới trước khi khóa hết hạn để hai lượt quét không chồng nhau
const CRON_TIME_BUDGET_MS = 40_000;
const CRON_BATCH_SIZE = 50;
const CRON_CONCURRENCY = 5;

const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
// Cổng không trả lời thì giữ đơn thêm một chút, vì khách có thể đã trả tiền
const EXPIRE_GRACE_MS = 2 * MINUTE_MS;
// Tiền có thể về trễ sau khi đơn đóng nên còn hỏi lại trong một ngày
const RECONCILE_WINDOW_MS = 24 * 60 * MINUTE_MS;
// Link mới được hỏi mỗi lượt quét, link cũ hỏi thưa hơn để không làm phiền cổng
const FRESH_ATTEMPT_MS = 15 * MINUTE_MS;
const OLD_ATTEMPT_INTERVAL_MS = 10 * MINUTE_MS;
const BOOKING_CHECK_INTERVAL_SECONDS = 5;

/** Chủ động hỏi cổng thanh toán khi không nhận được phản hồi, và đóng đơn quá hạn. */
@Injectable()
export class PaymentReconcileService {
  private readonly logger = new Logger(PaymentReconcileService.name);

  constructor(
    @InjectRepository(PaymentTransaction)
    private readonly transactionRepository: Repository<PaymentTransaction>,
    @InjectRepository(Booking)
    private readonly bookingRepository: Repository<Booking>,
    @InjectRepository(SeatHold)
    private readonly seatHoldRepository: Repository<SeatHold>,
    private readonly settlementService: PaymentSettlementService,
    private readonly momoService: MomoService,
    private readonly vnpayService: VnpayService,
    private readonly paypalService: PaypalService,
    private readonly stripeService: StripeService,
    private readonly redisService: RedisService,
  ) {}

  /**
   * Hỏi cổng kết quả của một lần thanh toán rồi cập nhật đơn theo kết quả đó.
   *
   * @param transaction Lần thanh toán cần kiểm tra
   * @returns Trạng thái cổng trả về, UNKNOWN nếu chưa kết luận được
   */
  async checkTransaction(
    transaction: PaymentTransaction,
  ): Promise<EGatewayState> {
    await this.transactionRepository.update(
      { id: transaction.id },
      { lastCheckedAt: new Date() },
    );
    let result = await this.askGateway(transaction);
    // PayPal chỉ thu tiền khi máy chủ yêu cầu, sau khi khách đã đồng ý
    if (result.state === EGatewayState.APPROVED) {
      result = await this.captureIfPayable(transaction);
    }
    // Trang Stripe sống ít nhất 30 phút, dài hơn hạn của đơn nên phải tự đóng
    if (
      result.state === EGatewayState.PENDING &&
      transaction.method === EPaymentMethod.STRIPE
    ) {
      result = await this.closeStripeIfStale(transaction, result);
    }
    await this.applyResult(transaction, result);
    return result.state;
  }

  /** Ghi kết quả của cổng (từ IPN, trang quay về hoặc tra cứu) vào đơn. */
  async applyResult(
    transaction: PaymentTransaction,
    result: IGatewayResult,
  ): Promise<void> {
    if (result.state === EGatewayState.PAID) {
      await this.settlementService.settlePaidTransaction(
        transaction.id,
        result.amount,
        result.transactionCode,
      );
    }
    if (result.state === EGatewayState.FAILED) {
      await this.settlementService.markAttemptFailed(transaction.id);
    }
  }

  /**
   * Hỏi lại mọi lần thanh toán còn dở của một đơn.
   *
   * @returns false nếu có cổng chưa trả lời được, khi đó chưa nên đóng đơn
   */
  async checkBooking(bookingId: number): Promise<boolean> {
    const pending = await this.transactionRepository.find({
      where: { bookingId, status: EPaymentStatus.PENDING_PAYMENT },
      order: { id: 'DESC' },
    });
    const states = await Promise.all(
      pending.map((transaction) => this.checkSafely(transaction)),
    );
    return !states.includes(EGatewayState.UNKNOWN);
  }

  /** Như checkBooking nhưng giãn cách, dùng khi khách mở hoặc tải lại trang kết quả liên tục. */
  async checkBookingThrottled(bookingId: number): Promise<void> {
    // Khóa tự hết hạn thay vì chủ động nhả, nhờ đó thành khoảng nghỉ giữa hai lần hỏi
    const canCheck = await this.redisService.acquireLock(
      `payment-check:${bookingId}`,
      randomUUID(),
      BOOKING_CHECK_INTERVAL_SECONDS,
    );
    if (canCheck) {
      await this.checkBooking(bookingId);
    }
  }

  /**
   * Mỗi phút hỏi lại các link chưa có kết quả, kể cả của đơn đã đóng để không bỏ sót tiền về trễ.
   */
  @Cron('*/1 * * * *')
  async reconcilePendingTransactions(): Promise<void> {
    await this.runExclusive(RECONCILE_CRON_LOCK_KEY, async (deadline) => {
      const now = Date.now();
      const pending = await this.transactionRepository
        .createQueryBuilder('transaction')
        .where('transaction.status = :status', {
          status: EPaymentStatus.PENDING_PAYMENT,
        })
        .andWhere('transaction.createdAt > :windowStart', {
          windowStart: new Date(now - RECONCILE_WINDOW_MS),
        })
        .andWhere(
          '(transaction.createdAt > :freshStart OR transaction.lastCheckedAt IS NULL OR transaction.lastCheckedAt < :oldLimit)',
          {
            freshStart: new Date(now - FRESH_ATTEMPT_MS),
            oldLimit: new Date(now - OLD_ATTEMPT_INTERVAL_MS),
          },
        )
        .orderBy('transaction.lastCheckedAt', 'ASC', 'NULLS FIRST')
        .take(CRON_BATCH_SIZE)
        .getMany();
      await this.runInChunks(pending, deadline, (transaction) =>
        this.checkSafely(transaction),
      );
    });
  }

  /** Mỗi phút đóng các đơn quá hạn và dọn ghế giữ dở không gắn với đơn nào. */
  @Cron('*/1 * * * *')
  async expireOverdueBookings(): Promise<void> {
    await this.runExclusive(EXPIRE_CRON_LOCK_KEY, async (deadline) => {
      const now = new Date();
      // Bước 1: Hỏi cổng lần cuối rồi mới đóng đơn, tận dụng index (status, expiredAt)
      const overdue = await this.bookingRepository.find({
        where: { status: EBookingStatus.PENDING, expiredAt: LessThan(now) },
        select: ['id', 'expiredAt'],
        order: { expiredAt: 'ASC' },
        take: CRON_BATCH_SIZE,
      });
      await this.runInChunks(overdue, deadline, (booking) =>
        this.closeOverdueBooking(booking),
      );

      // Bước 2: Dọn ghế đang giữ quá hạn mà khách chưa tạo đơn
      await this.releaseStaleHolds(now);
    });
  }

  // ─── PRIVATE HELPERS ──────────────────────────────────────────────────

  private askGateway(transaction: PaymentTransaction): Promise<IGatewayResult> {
    const { method, gatewayOrderCode, gatewayOrderId, gatewayCreatedAt } =
      transaction;
    if (method === EPaymentMethod.MOMO) {
      return this.momoService.queryPayment(gatewayOrderCode);
    }
    if (method === EPaymentMethod.VNPAY && gatewayCreatedAt) {
      return this.vnpayService.queryPayment(gatewayOrderCode, gatewayCreatedAt);
    }
    if (method === EPaymentMethod.PAYPAL && gatewayOrderId) {
      return this.paypalService.queryPayment(
        gatewayOrderId,
        transaction.amount,
      );
    }
    if (method === EPaymentMethod.STRIPE && gatewayOrderId) {
      return this.stripeService.queryPayment(gatewayOrderId, gatewayOrderCode);
    }
    // Link cũ thiếu dữ liệu tra cứu, chỉ còn cách chờ cổng gọi về
    return Promise.resolve(unpaidResult(EGatewayState.UNKNOWN));
  }

  /** Không thu tiền PayPal cho đơn đã đóng, đã trả hoặc đã đổi tổng tiền. */
  private async captureIfPayable(
    transaction: PaymentTransaction,
  ): Promise<IGatewayResult> {
    const booking = await this.bookingRepository.findOne({
      where: { id: transaction.bookingId },
    });
    if (
      !transaction.gatewayOrderId ||
      booking?.status !== EBookingStatus.PENDING ||
      booking.totalAmount !== transaction.amount
    ) {
      return unpaidResult(EGatewayState.FAILED);
    }
    return this.paypalService.captureOrder(
      transaction.gatewayOrderId,
      transaction.gatewayOrderCode,
      transaction.amount,
    );
  }

  /** Đóng trang Stripe khi đơn đã kết thúc, hết hạn hoặc đã đổi tổng tiền. */
  private async closeStripeIfStale(
    transaction: PaymentTransaction,
    current: IGatewayResult,
  ): Promise<IGatewayResult> {
    const booking = await this.bookingRepository.findOne({
      where: { id: transaction.bookingId },
    });
    const canStillPay =
      booking?.status === EBookingStatus.PENDING &&
      booking.totalAmount === transaction.amount &&
      (!booking.expiredAt || booking.expiredAt.getTime() > Date.now());
    if (canStillPay || !transaction.gatewayOrderId) {
      return current;
    }
    return this.stripeService.closeSession(
      transaction.gatewayOrderId,
      transaction.gatewayOrderCode,
    );
  }

  /** Một giao dịch lỗi không được làm dừng việc kiểm tra các giao dịch khác. */
  private async checkSafely(
    transaction: PaymentTransaction,
  ): Promise<EGatewayState> {
    try {
      return await this.checkTransaction(transaction);
    } catch (error) {
      this.logger.error(
        `Không cập nhật được giao dịch ${transaction.gatewayOrderCode}`,
        error instanceof Error ? error.stack : undefined,
      );
      return EGatewayState.UNKNOWN;
    }
  }

  private async closeOverdueBooking(
    booking: Pick<Booking, 'id' | 'expiredAt'>,
  ): Promise<void> {
    const isConclusive = await this.checkBooking(booking.id);
    const isInGrace =
      Date.now() - booking.expiredAt.getTime() < EXPIRE_GRACE_MS;
    if (!isConclusive && isInGrace) {
      return;
    }
    try {
      // Đơn vừa được xác nhận trả tiền ở bước trên sẽ không còn PENDING nên không bị đóng
      await this.settlementService.expireBooking(booking.id);
    } catch (error) {
      this.logger.error(
        `Không đóng được đơn quá hạn #${booking.id}`,
        error instanceof Error ? error.stack : undefined,
      );
    }
  }

  private async releaseStaleHolds(now: Date): Promise<void> {
    const staleHolds = await this.seatHoldRepository.find({
      where: { status: ESeatHoldStatus.HOLDING, expiredAt: LessThan(now) },
      select: ['id', 'showtimeId'],
    });
    if (staleHolds.length === 0) {
      return;
    }
    await this.seatHoldRepository.update(
      {
        id: In(staleHolds.map((hold) => hold.id)),
        status: ESeatHoldStatus.HOLDING,
      },
      { status: ESeatHoldStatus.RELEASED },
    );
    for (const showtimeId of new Set(staleHolds.map((h) => h.showtimeId))) {
      await this.settlementService.broadcastSeatUpdate(showtimeId);
    }
  }

  /** Chỉ một máy chủ được chạy tác vụ trong cùng một lượt. */
  private async runExclusive(
    lockKey: string,
    task: (deadline: number) => Promise<void>,
  ): Promise<void> {
    const lockToken = randomUUID();
    const hasLock = await this.redisService.acquireLock(
      lockKey,
      lockToken,
      CRON_LOCK_TTL_SECONDS,
    );
    if (!hasLock) {
      return;
    }
    try {
      await task(Date.now() + CRON_TIME_BUDGET_MS);
    } finally {
      await this.redisService.releaseLock(lockKey, lockToken);
    }
  }

  private async runInChunks<T>(
    items: T[],
    deadline: number,
    task: (item: T) => Promise<unknown>,
  ): Promise<void> {
    for (let i = 0; i < items.length; i += CRON_CONCURRENCY) {
      if (Date.now() >= deadline) {
        return;
      }
      await Promise.all(items.slice(i, i + CRON_CONCURRENCY).map(task));
    }
  }
}
