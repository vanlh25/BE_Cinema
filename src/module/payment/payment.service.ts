import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { randomBytes, randomUUID } from 'crypto';
import { DataSource, EntityManager, Not, Repository } from 'typeorm';
import { ApiResponse } from '../../core/dto/ApiResponse.dto';
import { CustomException } from '../../core/exceptions/custom.exception';
import type { BookingActor } from '../../core/security/guest/booking-actor';
import {
  getBookingContact,
  isBookingOwner,
} from '../booking/utils/booking-owner';
import { canOperateCinema } from '../../core/security/roles/staff-scope';
import { Booking } from '../booking/entities/booking.entity';
import {
  EBookingSource,
  EBookingStatus,
  ESeatHoldStatus,
} from '../booking/enums/booking.enum';
import { ERoomType } from '../cinema/enums/cinema.enum';
import { EDiscountType } from '../promotion/enums/promotion.enum';
import { RedisService } from '../redis/redis.service';
import { EUserRole } from '../users/enums/user.enum';
import { CreatePaymentUrlDto } from './dto/create-payment-url.dto';
import { PaymentTransaction } from './entities/payment-transaction.entity';
import { Payment } from './entities/payment.entity';
import {
  COUNTER_PAYMENT_METHODS,
  EPaymentChannel,
  EPaymentMethod,
  EPaymentStatus,
} from './enums/payment.enum';
import { IMoMoIpnPayload, MomoService } from './services/momo.service';
import { PaymentReconcileService } from './services/payment-reconcile.service';
import { PaymentSettlementService } from './services/payment-settlement.service';
import { PaypalService } from './services/paypal.service';
import { StripeService } from './services/stripe.service';
import { VnpayQueryParams, VnpayService } from './services/vnpay.service';

export interface IPrepareCheckoutResponse {
  bookingId: number;
  bookingCode: string;
  showtime: {
    id: number;
    movie?: string;
    cinema?: string;
    room?: string;
    publicStartTime?: Date;
  };
  seats: Array<{
    id: number;
    row?: string;
    column?: number;
    roomType?: ERoomType;
  }>;
  concessions: Array<{
    productId: number;
    name?: string;
    quantity: number;
    unitPrice: number;
    subtotal: number;
  }>;
  totalAmount: number;
  discountAmount: number;
  promotion: {
    code: string;
    discountType: EDiscountType;
    discountValue: number;
  } | null;
  expiredAt: Date;
  secondsRemaining: number;
  customerId: number | null;
  customerName: string | null;
  loyaltyPoints: number;
}

export interface ICreatePaymentUrlResponse {
  bookingId: number;
  payUrl: string;
  paymentRequired: boolean;
}

export interface IPaymentStatusResponse {
  bookingId: number;
  bookingCode: string;
  status: 'PENDING' | 'PAID' | 'FAILED' | 'EXPIRED';
  isLastAttemptFailed: boolean;
  hasPendingRefund: boolean;
  expiredAt?: Date;
  paymentMethod?: EPaymentMethod;
  transactionCode?: string;
  paymentDate?: Date;
}

export interface IVnpayIpnResponse {
  RspCode: string;
  Message: string;
}

interface IPaymentAttempt {
  bookingId: number;
  method: EPaymentMethod;
  amount: number;
  gatewayOrderCode: string;
  gatewayCreatedAt: Date;
  payUrl: string;
  gatewayOrderId?: string;
}

// Đủ dài cho một lượt hỏi cổng cũ và tạo link PayPal (hai lệnh, mỗi lệnh tối đa 15 giây)
const CHECKOUT_LOCK_TTL_SECONDS = 45;
const ATTEMPT_SUFFIX_BYTES = 3;

@Injectable()
export class PaymentService {
  private readonly logger = new Logger(PaymentService.name);

  constructor(
    @InjectRepository(PaymentTransaction)
    private readonly transactionRepository: Repository<PaymentTransaction>,
    @InjectRepository(Booking)
    private readonly bookingRepository: Repository<Booking>,
    @InjectDataSource()
    private readonly dataSource: DataSource,
    private readonly settlementService: PaymentSettlementService,
    private readonly reconcileService: PaymentReconcileService,
    private readonly momoService: MomoService,
    private readonly vnpayService: VnpayService,
    private readonly paypalService: PaypalService,
    private readonly stripeService: StripeService,
    private readonly redisService: RedisService,
  ) {}

  // ─── PREPARE CHECKOUT ─────────────────────────────────────────────────

  async prepareCheckout(
    currentUser: BookingActor,
    bookingId: number,
  ): Promise<ApiResponse<IPrepareCheckoutResponse>> {
    const booking = await this.bookingRepository.findOne({
      where: { id: bookingId },
      relations: [
        'showtime',
        'showtime.movie',
        'showtime.room',
        'showtime.room.cinema',
        'seatHolds',
        'seatHolds.seat',
        'seatHolds.seat.room',
        'bookingConcessions',
        'bookingConcessions.product',
        'promotion',
        'user',
      ],
    });

    if (!booking) {
      throw new CustomException(
        HttpStatus.NOT_FOUND,
        'BOOKING_NOT_FOUND',
        'Không tìm thấy đơn đặt vé',
      );
    }

    this.assertCanOperateBooking(booking, currentUser);

    if (booking.status !== EBookingStatus.PENDING) {
      throw new CustomException(
        HttpStatus.BAD_REQUEST,
        'BOOKING_NOT_PENDING',
        `Đơn đặt vé không ở trạng thái chờ thanh toán (trạng thái hiện tại: ${booking.status})`,
      );
    }

    const now = new Date();
    if (booking.expiredAt && booking.expiredAt < now) {
      throw new CustomException(
        HttpStatus.BAD_REQUEST,
        'BOOKING_EXPIRED',
        'Đơn đặt vé đã hết hạn',
      );
    }

    const seats = booking.seatHolds
      .filter((h) => h.status === ESeatHoldStatus.CONFIRMED)
      .map((h) => ({
        id: h.seatId,
        row: h.seat?.row,
        column: h.seat?.number,
        roomType: h.seat?.room?.roomType,
      }));

    const concessions = booking.bookingConcessions.map((bc) => ({
      productId: bc.productId,
      name: bc.product?.name,
      quantity: bc.quantity,
      unitPrice: bc.unitPrice,
      subtotal: bc.subtotal,
    }));

    const secondsRemaining = booking.expiredAt
      ? Math.max(
          0,
          Math.floor((booking.expiredAt.getTime() - now.getTime()) / 1000),
        )
      : 0;

    return new ApiResponse(true, 'Lấy thông tin thanh toán thành công', {
      bookingId: booking.id,
      bookingCode: booking.bookingCode,
      showtime: {
        id: booking.showtimeId,
        movie: booking.showtime?.movie?.title,
        cinema: booking.showtime?.room?.cinema?.name,
        room: booking.showtime?.room?.name,
        publicStartTime: booking.showtime?.publicStartTime,
      },
      seats,
      concessions,
      totalAmount: booking.totalAmount,
      discountAmount: booking.discountAmount,
      promotion: booking.promotion
        ? {
            code: booking.promotion.code,
            discountType: booking.promotion.discountType,
            discountValue: booking.promotion.discountValue,
          }
        : null,
      expiredAt: booking.expiredAt,
      secondsRemaining,
      customerId: booking.userId ?? null,
      customerName: getBookingContact(booking)?.name ?? null,
      loyaltyPoints: booking.user?.loyaltyPoints || 0,
    });
  }

  // ─── CREATE PAYMENT URL ───────────────────────────────────────────────

  /**
   * Tạo link thanh toán cho đơn PENDING và lưu Payment(PENDING_PAYMENT).
   * Tự động xử lý hoàn tất trực tiếp nếu tổng tiền sau giảm giá bằng 0 VNĐ hoặc thu tiền mặt tại quầy.
   */
  async createPaymentUrl(
    currentUser: BookingActor,
    dto: CreatePaymentUrlDto,
    ipAddr: string,
  ): Promise<ApiResponse<ICreatePaymentUrlResponse>> {
    const booking = await this.bookingRepository.findOne({
      where: { id: dto.bookingId },
      relations: ['payment'],
    });

    if (!booking) {
      throw new CustomException(
        HttpStatus.NOT_FOUND,
        'BOOKING_NOT_FOUND',
        'Không tìm thấy đơn đặt vé',
      );
    }

    this.assertCanOperateBooking(booking, currentUser);

    if (booking.status !== EBookingStatus.PENDING) {
      throw new CustomException(
        HttpStatus.BAD_REQUEST,
        'BOOKING_NOT_PENDING',
        `Đơn đặt vé không ở trạng thái hợp lệ: ${booking.status}`,
      );
    }

    if (booking.expiredAt && booking.expiredAt.getTime() <= Date.now()) {
      throw new CustomException(
        HttpStatus.BAD_REQUEST,
        'BOOKING_EXPIRED',
        'Đơn đặt vé đã hết hạn thanh toán',
      );
    }

    if (booking.source === EBookingSource.OFFLINE) {
      return this.collectAtCounter(booking, currentUser, dto);
    }
    if (COUNTER_PAYMENT_METHODS.includes(dto.method)) {
      throw new CustomException(
        HttpStatus.FORBIDDEN,
        'INVALID_PAYMENT_METHOD',
        'Cách thanh toán này chỉ áp dụng cho nhân viên bán vé tại quầy',
      );
    }

    // Trường hợp đơn sau khuyến mãi/đổi điểm có tổng tiền bằng 0đ: hoàn tất ngay không gửi sang cổng ngoài
    if (booking.totalAmount === 0) {
      await this.settlementService.confirmDirectPayment(
        booking.id,
        dto.method,
        `FREE-${Date.now()}`,
        EPaymentChannel.ONLINE,
        booking.totalAmount,
      );
      return new ApiResponse(true, 'Xác nhận đơn miễn phí thành công', {
        bookingId: booking.id,
        payUrl: '',
        paymentRequired: false,
      });
    }

    return this.openGatewayExclusively(booking, dto.method, ipAddr);
  }

  /**
   * Thu tiền tại quầy: tiền mặt, chuyển khoản hoặc quẹt thẻ, luôn ghi vào ca đang mở của người thu.
   *
   * @throws CustomException (403) Khi người gọi không phải nhân viên hoặc chọn cổng trực tuyến
   * @throws CustomException (400) Khi chuyển khoản, quẹt thẻ mà thiếu mã giao dịch
   */
  private async collectAtCounter(
    booking: Booking,
    currentUser: BookingActor,
    { method, referenceCode }: CreatePaymentUrlDto,
  ): Promise<ApiResponse<ICreatePaymentUrlResponse>> {
    const isOperator =
      currentUser.role === EUserRole.ADMIN ||
      currentUser.role === EUserRole.STAFF;
    if (!isOperator || !COUNTER_PAYMENT_METHODS.includes(method)) {
      throw new CustomException(
        HttpStatus.FORBIDDEN,
        'INVALID_PAYMENT_METHOD',
        'Đơn tại quầy chỉ nhận tiền mặt, chuyển khoản hoặc thẻ do nhân viên thu',
      );
    }
    // Tiền mặt và đơn 0 đồng không có mã giao dịch để đối chiếu
    const needsReference =
      method !== EPaymentMethod.CASH && booking.totalAmount > 0;
    if (needsReference && !referenceCode) {
      throw new CustomException(
        HttpStatus.BAD_REQUEST,
        'REFERENCE_CODE_REQUIRED',
        'Vui lòng nhập mã giao dịch trên biên lai hoặc app ngân hàng',
      );
    }
    await this.settlementService.confirmDirectPayment(
      booking.id,
      method,
      `${method}-${Date.now()}`,
      EPaymentChannel.COUNTER,
      booking.totalAmount,
      {
        staffId: currentUser.id,
        referenceCode: needsReference ? (referenceCode ?? null) : null,
      },
    );
    return new ApiResponse(true, 'Đã ghi nhận thanh toán tại quầy', {
      bookingId: booking.id,
      payUrl: '',
      paymentRequired: false,
    });
  }

  /** Bấm thanh toán hai lần liền nhau không được tạo ra hai link cùng trả được tiền. */
  private async openGatewayExclusively(
    booking: Booking,
    method: EPaymentMethod,
    ipAddr: string,
  ): Promise<ApiResponse<ICreatePaymentUrlResponse>> {
    const lockKey = `checkout:${booking.id}`;
    const lockToken = randomUUID();
    const hasLock = await this.redisService.acquireLock(
      lockKey,
      lockToken,
      CHECKOUT_LOCK_TTL_SECONDS,
    );
    if (!hasLock) {
      throw new CustomException(
        HttpStatus.CONFLICT,
        'PAYMENT_IN_PROGRESS',
        'Yêu cầu thanh toán trước đang được xử lý, vui lòng đợi vài giây',
      );
    }
    try {
      return await this.openGateway(booking, method, ipAddr);
    } finally {
      await this.redisService.releaseLock(lockKey, lockToken);
    }
  }

  private async openGateway(
    booking: Booking,
    method: EPaymentMethod,
    ipAddr: string,
  ): Promise<ApiResponse<ICreatePaymentUrlResponse>> {
    // Bước 1: Khách có thể đã trả xong ở lần trước mà hệ thống chưa biết, hỏi cổng để không thu hai lần
    await this.reconcileService.checkBooking(booking.id);
    const current = await this.bookingRepository.findOne({
      where: { id: booking.id },
    });
    if (current?.status === EBookingStatus.PAID) {
      return new ApiResponse(true, 'Đơn đã được thanh toán', {
        bookingId: booking.id,
        payUrl: '',
        paymentRequired: false,
      });
    }

    // Bước 2: Dùng lại link còn hiệu lực cùng cổng và cùng số tiền.
    // VNPay từ chối mở lại một mã giao dịch nên luôn phải tạo link mới
    if (method !== EPaymentMethod.VNPAY) {
      const reusable = await this.transactionRepository.findOne({
        where: {
          bookingId: booking.id,
          method,
          amount: booking.totalAmount,
          status: EPaymentStatus.PENDING_PAYMENT,
        },
        order: { id: 'DESC' },
      });
      if (reusable?.payUrl) {
        // Quay lại link cũ sau khi cổng khác báo hỏng: đơn phải trở về trạng thái đang chờ trả
        await this.dataSource.transaction((manager) =>
          this.saveSummary(manager, reusable),
        );
        return new ApiResponse(true, 'Trả về link thanh toán đã tạo', {
          bookingId: booking.id,
          payUrl: reusable.payUrl,
          paymentRequired: true,
        });
      }
    }

    // Bước 3: Tạo link với mã riêng cho lần này
    const attempt = await this.requestPaymentLink(booking, method, ipAddr);

    // Bước 4: Lưu lần thanh toán và cập nhật phần tổng hợp của đơn
    await this.dataSource.transaction(async (manager) => {
      const locked = await manager.findOne(Booking, {
        where: { id: booking.id },
        lock: { mode: 'pessimistic_write' },
      });
      // Đơn bị hủy hoặc đổi bắp nước trong lúc chờ cổng: bỏ link này, khách chưa thấy nó
      if (
        locked?.status !== EBookingStatus.PENDING ||
        locked.totalAmount !== attempt.amount
      ) {
        throw new CustomException(
          HttpStatus.CONFLICT,
          'BOOKING_CHANGED',
          'Đơn vừa thay đổi, vui lòng tải lại đơn trước khi thanh toán',
        );
      }
      await manager.save(
        PaymentTransaction,
        manager.create(PaymentTransaction, attempt),
      );
      await this.saveSummary(manager, attempt);
    });

    return new ApiResponse(true, 'Tạo link thanh toán thành công', {
      bookingId: booking.id,
      payUrl: attempt.payUrl,
      paymentRequired: true,
    });
  }

  /** Ghi vào phần thanh toán tổng hợp link mà khách đang dùng. */
  private async saveSummary(
    manager: EntityManager,
    attempt: Pick<
      PaymentTransaction,
      'bookingId' | 'method' | 'amount' | 'payUrl'
    > & { gatewayOrderId?: string | null },
  ): Promise<void> {
    const summary = {
      method: attempt.method,
      channel: EPaymentChannel.ONLINE,
      amount: attempt.amount,
      status: EPaymentStatus.PENDING_PAYMENT,
      payUrl: attempt.payUrl ?? '',
      gatewayOrderId: attempt.gatewayOrderId ?? '',
    };
    const existing = await manager.findOne(Payment, {
      where: { bookingId: attempt.bookingId },
    });
    if (!existing) {
      await manager.save(
        Payment,
        manager.create(Payment, { ...summary, bookingId: attempt.bookingId }),
      );
      return;
    }
    // Đơn vừa được xác nhận trả tiền thì không được kéo ngược về đang chờ
    await manager.update(
      Payment,
      { id: existing.id, status: Not(EPaymentStatus.SUCCESS) },
      summary,
    );
  }

  /** Gọi cổng tương ứng để tạo link, mỗi lần gọi dùng một mã giao dịch mới. */
  private async requestPaymentLink(
    booking: Booking,
    method: EPaymentMethod,
    ipAddr: string,
  ): Promise<IPaymentAttempt> {
    const attempt = {
      bookingId: booking.id,
      method,
      amount: booking.totalAmount,
      gatewayOrderCode: `${booking.bookingCode}-${randomBytes(ATTEMPT_SUFFIX_BYTES).toString('hex').toUpperCase()}`,
      gatewayCreatedAt: new Date(),
    };
    switch (method) {
      case EPaymentMethod.MOMO:
        return {
          ...attempt,
          payUrl: await this.momoService.buildPaymentUrl(
            attempt.gatewayOrderCode,
            attempt.amount,
            booking.expiredAt,
          ),
        };
      case EPaymentMethod.VNPAY:
        return {
          ...attempt,
          payUrl: this.vnpayService.buildPaymentUrl(
            attempt.gatewayOrderCode,
            attempt.amount,
            ipAddr,
            booking.expiredAt,
            attempt.gatewayCreatedAt,
          ),
        };
      case EPaymentMethod.PAYPAL: {
        const order = await this.paypalService.buildPaymentUrl(
          attempt.gatewayOrderCode,
          attempt.amount,
        );
        return {
          ...attempt,
          payUrl: order.approveUrl,
          gatewayOrderId: order.paypalOrderId,
        };
      }
      case EPaymentMethod.STRIPE: {
        const session = await this.stripeService.createSession(
          attempt.gatewayOrderCode,
          attempt.amount,
        );
        return {
          ...attempt,
          payUrl: session.payUrl,
          gatewayOrderId: session.sessionId,
        };
      }
      default:
        throw new CustomException(
          HttpStatus.BAD_REQUEST,
          'INVALID_PAYMENT_METHOD',
          'Phương thức thanh toán không hợp lệ',
        );
    }
  }

  // ─── PAYMENT STATUS QUERIES (CHỐNG IDOR) ──────────────────────────────

  /** Tra cứu trạng thái theo ID đơn, chỉ chủ đơn và nhân viên được xem. */
  async getPaymentStatus(
    currentUser: BookingActor,
    bookingId: number,
  ): Promise<ApiResponse<IPaymentStatusResponse>> {
    return this.readPaymentStatus(currentUser, { id: bookingId });
  }

  /** Tra cứu trạng thái theo mã đơn, dùng ở trang kết quả sau khi rời cổng. */
  async getPaymentStatusByBookingCode(
    currentUser: BookingActor,
    bookingCode: string,
  ): Promise<ApiResponse<IPaymentStatusResponse>> {
    return this.readPaymentStatus(currentUser, {
      bookingCode: bookingCode.trim(),
    });
  }

  private async readPaymentStatus(
    currentUser: BookingActor,
    where: Pick<Booking, 'id'> | Pick<Booking, 'bookingCode'>,
  ): Promise<ApiResponse<IPaymentStatusResponse>> {
    // Bước 1: Tải đơn và kiểm tra quyền xem trước khi làm bất cứ việc gì khác
    const query = {
      where,
      relations: ['payment', 'showtime', 'showtime.room'],
    };
    let booking = await this.bookingRepository.findOne(query);
    if (!booking) {
      throw new CustomException(
        HttpStatus.NOT_FOUND,
        'BOOKING_NOT_FOUND',
        'Không tìm thấy đơn đặt vé',
      );
    }
    this.assertCanViewBooking(booking, currentUser);

    // Bước 2: Đơn còn chờ mà đã mở cổng thì hỏi thẳng cổng, không chỉ đợi IPN
    if (
      booking.status === EBookingStatus.PENDING &&
      booking.payment?.status === EPaymentStatus.PENDING_PAYMENT
    ) {
      await this.reconcileService.checkBookingThrottled(booking.id);
      booking = (await this.bookingRepository.findOne(query)) ?? booking;
    }

    const refundCount = await this.transactionRepository.count({
      where: { bookingId: booking.id, status: EPaymentStatus.REFUND_PENDING },
    });
    return new ApiResponse(
      true,
      'Lấy trạng thái thanh toán thành công',
      this.toPaymentStatusResponse(booking, refundCount > 0),
    );
  }

  // ─── GATEWAY CALLBACKS ────────────────────────────────────────────────

  /** Nhận kết quả MoMo gọi về; bỏ qua nếu chữ ký sai hoặc mã giao dịch lạ. */
  async processMoMoIPN(ipnData: IMoMoIpnPayload): Promise<void> {
    if (!this.momoService.verifyIpnSignature(ipnData)) {
      this.logger.warn('MoMo IPN: chữ ký không hợp lệ');
      return;
    }
    const orderCode = String(ipnData.orderId ?? '');
    const transaction = await this.findAttempt(orderCode, EPaymentMethod.MOMO);
    if (!transaction) {
      this.logger.warn(`MoMo IPN: không tìm thấy giao dịch ${orderCode}`);
      return;
    }
    await this.reconcileService.applyResult(
      transaction,
      this.momoService.toGatewayResult(ipnData),
    );
  }

  /**
   * Nhận kết quả VNPay gọi về và trả mã xác nhận theo quy định của VNPay.
   *
   * @returns 97 sai chữ ký, 01 không có giao dịch, 04 lệch tiền, 02 đã xử lý trước đó, 00 đã ghi nhận
   */
  async processVnpayIPN(query: VnpayQueryParams): Promise<IVnpayIpnResponse> {
    // Bước 1: Xác minh chữ ký và tìm đúng lần thanh toán
    if (!this.vnpayService.verifyIpnSignature(query)) {
      this.logger.warn('VNPay IPN: chữ ký không hợp lệ');
      return { RspCode: '97', Message: 'Invalid signature' };
    }
    const orderCode = String(query['vnp_TxnRef'] ?? '');
    const transaction = await this.findAttempt(orderCode, EPaymentMethod.VNPAY);
    if (!transaction) {
      this.logger.warn(`VNPay IPN: không tìm thấy giao dịch ${orderCode}`);
      return { RspCode: '01', Message: 'Order not found' };
    }
    if (this.isSettled(transaction)) {
      return { RspCode: '02', Message: 'Order already confirmed' };
    }

    // Bước 2: Ghi nhận kết quả, kể cả khi lệch tiền thì vẫn phải lưu lại để hoàn
    await this.reconcileService.applyResult(
      transaction,
      this.vnpayService.toGatewayResult(query),
    );
    if (Number(query['vnp_Amount']) !== transaction.amount * 100) {
      this.logger.warn(`VNPay IPN: lệch số tiền ở giao dịch ${orderCode}`);
      return { RspCode: '04', Message: 'Invalid amount' };
    }
    return { RspCode: '00', Message: 'Confirm Success' };
  }

  /**
   * Khách quay về từ MoMo: hỏi thẳng MoMo kết quả vì IPN có thể không tới được máy chủ.
   *
   * @returns Mã đơn đặt vé để mở trang kết quả
   */
  async handleMomoReturn(orderCode: string): Promise<string> {
    const transaction = await this.findAttempt(orderCode, EPaymentMethod.MOMO);
    return this.finishReturn(orderCode, transaction, (attempt) =>
      this.reconcileService.checkTransaction(attempt),
    );
  }

  /**
   * Khách quay về từ VNPay. Tham số quay về được ký giống hệt IPN nên khi chữ ký đúng
   * thì xử lý như IPN; nhờ vậy vẫn ra vé khi VNPay không gọi được về máy chủ.
   */
  async handleVnpayReturn(query: VnpayQueryParams): Promise<string> {
    const orderCode = String(query['vnp_TxnRef'] ?? '');
    const transaction = await this.findAttempt(orderCode, EPaymentMethod.VNPAY);
    return this.finishReturn(orderCode, transaction, () =>
      this.processVnpayIPN(query),
    );
  }

  /** Khách đã đồng ý trả ở PayPal: kiểm tra đơn rồi mới thu tiền. */
  async handlePaypalReturn(
    orderCode: string,
    paypalToken: string,
  ): Promise<string> {
    const transaction = await this.findPaypalAttempt(orderCode, paypalToken);
    return this.finishReturn(orderCode, transaction, (attempt) =>
      this.reconcileService.checkTransaction(attempt),
    );
  }

  /** Khách bấm hủy ở PayPal: chỉ lần thanh toán này kết thúc, đơn và ghế vẫn còn. */
  async handlePaypalCancel(
    orderCode: string,
    paypalToken: string,
  ): Promise<string> {
    const transaction = await this.findPaypalAttempt(orderCode, paypalToken);
    return this.finishReturn(orderCode, transaction, (attempt) =>
      this.settlementService.markAttemptFailed(attempt.id),
    );
  }

  /** Khách trả xong ở Stripe: hỏi thẳng Stripe chứ không tin địa chỉ quay về. */
  async handleStripeReturn(orderCode: string): Promise<string> {
    const transaction = await this.findAttempt(
      orderCode,
      EPaymentMethod.STRIPE,
    );
    return this.finishReturn(orderCode, transaction, (attempt) =>
      this.reconcileService.checkTransaction(attempt),
    );
  }

  /** Khách bấm quay lại ở Stripe: đóng trang thanh toán đó, đơn và ghế vẫn còn. */
  async handleStripeCancel(orderCode: string, token: string): Promise<string> {
    const transaction = await this.findAttempt(
      orderCode,
      EPaymentMethod.STRIPE,
    );
    return this.finishReturn(orderCode, transaction, async (attempt) => {
      if (
        !attempt.gatewayOrderId ||
        !this.stripeService.isCancelTokenValid(orderCode, token)
      ) {
        this.logger.warn(`Stripe: yêu cầu hủy không hợp lệ ${orderCode}`);
        return;
      }
      await this.reconcileService.applyResult(
        attempt,
        await this.stripeService.closeSession(
          attempt.gatewayOrderId,
          orderCode,
        ),
      );
    });
  }

  // ─── PRIVATE HELPERS ──────────────────────────────────────────────────

  private findAttempt(
    gatewayOrderCode: string,
    method: EPaymentMethod,
  ): Promise<PaymentTransaction | null> {
    if (!gatewayOrderCode) {
      return Promise.resolve(null);
    }
    return this.transactionRepository.findOne({
      where: { gatewayOrderCode, method },
      relations: ['booking'],
    });
  }

  /** SECURITY: token do PayPal cấp phải khớp, biết mã đơn thôi thì không thao tác được. */
  private async findPaypalAttempt(
    orderCode: string,
    paypalToken: string,
  ): Promise<PaymentTransaction | null> {
    const transaction = await this.findAttempt(
      orderCode,
      EPaymentMethod.PAYPAL,
    );
    if (!transaction || transaction.gatewayOrderId !== paypalToken) {
      this.logger.warn(`PayPal: mã xác nhận không khớp giao dịch ${orderCode}`);
      return null;
    }
    return transaction;
  }

  /** Khoản tiền này đã được ghi nhận, không xử lý lại. */
  private isSettled(transaction: PaymentTransaction): boolean {
    return (
      transaction.status === EPaymentStatus.SUCCESS ||
      transaction.status === EPaymentStatus.REFUND_PENDING ||
      transaction.status === EPaymentStatus.REFUNDED
    );
  }

  /** Xử lý lần quay về; lỗi chỉ ghi log vì khách vẫn phải được đưa tới trang kết quả. */
  private async finishReturn(
    orderCode: string,
    transaction: PaymentTransaction | null,
    handle: (transaction: PaymentTransaction) => Promise<unknown>,
  ): Promise<string> {
    if (!transaction) {
      return orderCode;
    }
    if (!this.isSettled(transaction)) {
      try {
        await handle(transaction);
      } catch (error) {
        this.logger.error(
          `Chưa ghi nhận được kết quả của giao dịch ${orderCode}, sẽ hỏi lại sau`,
          error instanceof Error ? error.stack : undefined,
        );
      }
    }
    return transaction.booking.bookingCode;
  }

  private assertCanOperateBooking(
    booking: Booking,
    currentUser: BookingActor,
  ): void {
    const isAuthorized =
      isBookingOwner(booking, currentUser) ||
      currentUser.role === EUserRole.ADMIN;
    if (!isAuthorized) {
      throw new CustomException(
        HttpStatus.FORBIDDEN,
        'FORBIDDEN',
        'Bạn không có quyền thao tác với đơn đặt vé này',
      );
    }
  }

  private assertCanViewBooking(
    booking: Booking,
    currentUser: BookingActor,
  ): void {
    if (
      !isBookingOwner(booking, currentUser) &&
      !canOperateCinema(currentUser, booking.showtime?.room?.cinemaId)
    ) {
      throw new CustomException(
        HttpStatus.FORBIDDEN,
        'FORBIDDEN',
        'Bạn không có quyền xem trạng thái thanh toán của đơn này',
      );
    }
  }

  private toPaymentStatusResponse(
    booking: Booking,
    hasPendingRefund: boolean,
  ): IPaymentStatusResponse {
    const statusByBooking: Record<
      EBookingStatus,
      IPaymentStatusResponse['status']
    > = {
      [EBookingStatus.PAID]: 'PAID',
      [EBookingStatus.EXPIRED]: 'EXPIRED',
      [EBookingStatus.CANCELLED]: 'FAILED',
      [EBookingStatus.PENDING]: 'PENDING',
    };
    return {
      bookingId: booking.id,
      bookingCode: booking.bookingCode,
      status: statusByBooking[booking.status],
      // Lần trả vừa rồi hỏng nhưng đơn còn hạn: khách được chọn cách khác
      isLastAttemptFailed:
        booking.status === EBookingStatus.PENDING &&
        booking.payment?.status === EPaymentStatus.FAILED,
      hasPendingRefund,
      expiredAt: booking.expiredAt,
      paymentMethod: booking.payment?.method,
      transactionCode: booking.payment?.transactionCode,
      paymentDate: booking.payment?.paymentDate,
    };
  }
}
