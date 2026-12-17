import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Cron } from '@nestjs/schedule';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { randomUUID } from 'crypto';
import { DataSource, In, LessThan, Repository } from 'typeorm';
import { ApiResponse } from '../../core/dto/ApiResponse.dto';
import { CustomException } from '../../core/exceptions/custom.exception';
import { IAuthenticatedUser } from '../../core/security/jwt/jwt-payload.interface';
import { BookingConcession } from '../booking/entities/booking-concession.entity';
import { Booking } from '../booking/entities/booking.entity';
import { SeatHold } from '../booking/entities/seat-hold.entity';
import {
  EBookingSource,
  EBookingStatus,
  ESeatHoldStatus,
} from '../booking/enums/booking.enum';
import { SeatGateway } from '../booking/seat.gateway';
import { ERoomType } from '../cinema/enums/cinema.enum';
import { ConcessionProduct } from '../concession/entities/concession-product.entity';
import { MailService } from '../mails/mail.service';
import { ENotificationType } from '../notification/enums/notification.enum';
import { Promotion } from '../promotion/entities/promotion.entity';
import { EDiscountType } from '../promotion/enums/promotion.enum';
import { RedisService } from '../redis/redis.service';
import { Ticket } from '../ticket/entities/ticket.entity';
import { TicketService } from '../ticket/ticket.service';
import { User } from '../users/entities/user.entity';
import { EUserRole } from '../users/enums/user.enum';
import { CreatePaymentUrlDto } from './dto/create-payment-url.dto';
import { Payment } from './entities/payment.entity';
import {
  EPaymentChannel,
  EPaymentMethod,
  EPaymentStatus,
} from './enums/payment.enum';
import { IMoMoIpnPayload, MomoService } from './services/momo.service';
import { PaypalService } from './services/paypal.service';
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
  paymentMethod?: EPaymentMethod;
  transactionCode?: string;
  paymentDate?: Date;
}

export interface IVnpayIpnResponse {
  RspCode: string;
  Message: string;
}

const LOYALTY_EARN_RATE = 0.1;
const EXPIRE_CRON_LOCK_KEY = 'cron:expire-overdue-bookings';
const EXPIRE_CRON_LOCK_TTL_SECONDS = 50;

@Injectable()
export class PaymentService {
  private readonly logger = new Logger(PaymentService.name);

  constructor(
    @InjectRepository(Payment)
    private readonly paymentRepository: Repository<Payment>,
    @InjectRepository(Booking)
    private readonly bookingRepository: Repository<Booking>,
    @InjectRepository(SeatHold)
    private readonly seatHoldRepository: Repository<SeatHold>,
    @InjectDataSource()
    private readonly dataSource: DataSource,
    private readonly momoService: MomoService,
    private readonly vnpayService: VnpayService,
    private readonly paypalService: PaypalService,
    private readonly ticketService: TicketService,
    private readonly redisService: RedisService,
    private readonly seatGateway: SeatGateway,
    private readonly eventEmitter: EventEmitter2,
    private readonly mailService: MailService,
  ) {}

  // ─── PREPARE CHECKOUT ─────────────────────────────────────────────────

  async prepareCheckout(
    currentUser: IAuthenticatedUser,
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
      customerName: booking.user?.fullName || booking.user?.email || null,
      loyaltyPoints: booking.user?.loyaltyPoints || 0,
    });
  }

  // ─── CREATE PAYMENT URL ───────────────────────────────────────────────

  /**
   * Tạo link thanh toán cho đơn PENDING và lưu Payment(PENDING_PAYMENT).
   * Tự động xử lý hoàn tất trực tiếp nếu tổng tiền sau giảm giá bằng 0 VNĐ hoặc thu tiền mặt tại quầy.
   */
  async createPaymentUrl(
    currentUser: IAuthenticatedUser,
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

    // Trường hợp đơn sau khuyến mãi/đổi điểm có tổng tiền bằng 0đ: hoàn tất ngay không gửi sang cổng ngoài
    if (booking.totalAmount === 0) {
      const channel =
        booking.source === EBookingSource.OFFLINE
          ? EPaymentChannel.COUNTER
          : EPaymentChannel.ONLINE;
      await this.confirmPaymentSuccess(
        booking.id,
        dto.method,
        `FREE-${Date.now()}`,
        channel,
      );
      return new ApiResponse(true, 'Xác nhận đơn miễn phí thành công', {
        bookingId: booking.id,
        payUrl: '',
        paymentRequired: false,
      });
    }

    // Trường hợp thanh toán tiền mặt tại quầy: bắt buộc vai trò STAFF/ADMIN và đơn OFFLINE
    if (dto.method === EPaymentMethod.CASH) {
      const isOperator =
        currentUser.role === EUserRole.ADMIN ||
        currentUser.role === EUserRole.STAFF;
      if (!isOperator || booking.source !== EBookingSource.OFFLINE) {
        throw new CustomException(
          HttpStatus.FORBIDDEN,
          'INVALID_PAYMENT_METHOD',
          'Thanh toán tiền mặt chỉ áp dụng cho nhân viên bán vé tại quầy',
        );
      }

      await this.confirmPaymentSuccess(
        booking.id,
        EPaymentMethod.CASH,
        `CASH-${Date.now()}`,
        EPaymentChannel.COUNTER,
      );
      return new ApiResponse(true, 'Thanh toán tiền mặt thành công', {
        bookingId: booking.id,
        payUrl: '',
        paymentRequired: false,
      });
    }

    // Chỉ tái sử dụng payUrl cũ nếu cùng phương thức thanh toán VÀ tổng tiền không thay đổi
    if (
      booking.payment?.payUrl &&
      booking.payment.status === EPaymentStatus.PENDING_PAYMENT &&
      booking.payment.method === dto.method &&
      booking.payment.amount === booking.totalAmount
    ) {
      return new ApiResponse(true, 'Trả về link thanh toán đã tạo', {
        bookingId: booking.id,
        payUrl: booking.payment.payUrl,
        paymentRequired: true,
      });
    }

    let payUrl = '';
    let gatewayOrderId: string | undefined;

    switch (dto.method) {
      case EPaymentMethod.MOMO:
        payUrl = await this.momoService.buildPaymentUrl(
          booking.bookingCode,
          booking.totalAmount,
        );
        break;
      case EPaymentMethod.VNPAY:
        payUrl = this.vnpayService.buildPaymentUrl(
          booking.bookingCode,
          booking.totalAmount,
          ipAddr,
        );
        break;
      case EPaymentMethod.PAYPAL: {
        const result = await this.paypalService.buildPaymentUrl(
          booking.bookingCode,
          booking.totalAmount,
        );
        payUrl = result.approveUrl;
        gatewayOrderId = result.paypalOrderId;
        break;
      }
      default:
        throw new CustomException(
          HttpStatus.BAD_REQUEST,
          'INVALID_PAYMENT_METHOD',
          'Phương thức thanh toán không hợp lệ',
        );
    }

    await this.dataSource.transaction(async (manager) => {
      const existingPayment = await manager.findOne(Payment, {
        where: { bookingId: booking.id },
      });

      if (!existingPayment) {
        const created = manager.create(Payment, {
          bookingId: booking.id,
          method: dto.method,
          channel: EPaymentChannel.ONLINE,
          amount: booking.totalAmount,
          status: EPaymentStatus.PENDING_PAYMENT,
          payUrl,
          gatewayOrderId,
        });
        await manager.save(Payment, created);
      } else {
        existingPayment.method = dto.method;
        existingPayment.channel = EPaymentChannel.ONLINE;
        existingPayment.amount = booking.totalAmount;
        existingPayment.status = EPaymentStatus.PENDING_PAYMENT;
        existingPayment.payUrl = payUrl;
        existingPayment.gatewayOrderId = gatewayOrderId ?? '';
        await manager.save(Payment, existingPayment);
      }
    });

    return new ApiResponse(true, 'Tạo link thanh toán thành công', {
      bookingId: booking.id,
      payUrl,
      paymentRequired: true,
    });
  }

  // ─── PAYMENT STATUS QUERIES (CHỐNG IDOR) ──────────────────────────────

  async getPaymentStatus(
    currentUser: IAuthenticatedUser,
    bookingId: number,
  ): Promise<ApiResponse<IPaymentStatusResponse>> {
    const booking = await this.bookingRepository.findOne({
      where: { id: bookingId },
      relations: ['payment'],
    });

    if (!booking) {
      throw new CustomException(
        HttpStatus.NOT_FOUND,
        'BOOKING_NOT_FOUND',
        'Không tìm thấy đơn đặt vé',
      );
    }

    this.assertCanViewBooking(booking, currentUser);
    return new ApiResponse(
      true,
      'Lấy trạng thái thanh toán thành công',
      this.toPaymentStatusResponse(booking),
    );
  }

  async getPaymentStatusByBookingCode(
    currentUser: IAuthenticatedUser,
    bookingCode: string,
  ): Promise<ApiResponse<IPaymentStatusResponse>> {
    const booking = await this.bookingRepository.findOne({
      where: { bookingCode: bookingCode.trim() },
      relations: ['payment'],
    });

    if (!booking) {
      throw new CustomException(
        HttpStatus.NOT_FOUND,
        'BOOKING_NOT_FOUND',
        'Không tìm thấy đơn đặt vé',
      );
    }

    this.assertCanViewBooking(booking, currentUser);
    return new ApiResponse(
      true,
      'Lấy trạng thái thanh toán thành công',
      this.toPaymentStatusResponse(booking),
    );
  }

  // ─── MOMO IPN HANDLER ─────────────────────────────────────────────────

  async processMoMoIPN(ipnData: IMoMoIpnPayload): Promise<void> {
    if (!this.momoService.verifyIpnSignature(ipnData)) {
      this.logger.warn('MoMo IPN: invalid signature — rejected');
      return;
    }

    const orderId = String(ipnData.orderId ?? '');
    const amount = Number(ipnData.amount);
    const resultCode = Number(ipnData.resultCode);
    const transId = String(ipnData.transId ?? '');

    const booking = await this.bookingRepository.findOne({
      where: { bookingCode: orderId },
    });
    if (!booking) {
      this.logger.warn(`MoMo IPN: booking not found for orderId=${orderId}`);
      return;
    }

    if (amount !== booking.totalAmount) {
      this.logger.warn(
        `MoMo IPN: amount mismatch for ${orderId}. Expected=${booking.totalAmount}, Got=${amount}`,
      );
      return;
    }

    if (booking.status === EBookingStatus.PAID) {
      this.logger.log(`MoMo IPN: ${orderId} already PAID — idempotent skip`);
      return;
    }

    if (booking.status !== EBookingStatus.PENDING) {
      this.logger.warn(
        `MoMo IPN: ${orderId} has status=${booking.status} — ignore`,
      );
      return;
    }

    if (resultCode === 0) {
      await this.confirmPaymentSuccess(
        booking.id,
        EPaymentMethod.MOMO,
        transId,
        EPaymentChannel.ONLINE,
      );
    } else {
      await this.markPaymentFailed(booking.id);
      this.logger.warn(
        `MoMo IPN: payment failed for ${orderId}, resultCode=${resultCode}`,
      );
    }
  }

  // ─── VNPAY IPN HANDLER ────────────────────────────────────────────────

  async processVnpayIPN(query: VnpayQueryParams): Promise<IVnpayIpnResponse> {
    if (!this.vnpayService.verifyIpnSignature(query)) {
      this.logger.warn('VNPay IPN: invalid signature — rejected');
      return { RspCode: '97', Message: 'Invalid signature' };
    }

    const orderId = String(query['vnp_TxnRef'] ?? '');
    const responseCode = String(query['vnp_ResponseCode'] ?? '');
    const transactionStatus = String(query['vnp_TransactionStatus'] ?? '');
    const vnpAmount = Number(query['vnp_Amount']);
    const transId = String(query['vnp_TransactionNo'] ?? '');

    const booking = await this.bookingRepository.findOne({
      where: { bookingCode: orderId },
    });
    if (!booking) {
      this.logger.warn(`VNPay IPN: booking not found for orderId=${orderId}`);
      return { RspCode: '01', Message: 'Order not found' };
    }

    if (vnpAmount !== booking.totalAmount * 100) {
      this.logger.warn(
        `VNPay IPN: amount mismatch for ${orderId}. Expected=${booking.totalAmount * 100}, Got=${vnpAmount}`,
      );
      return { RspCode: '04', Message: 'Invalid amount' };
    }

    if (booking.status === EBookingStatus.PAID) {
      this.logger.log(`VNPay IPN: ${orderId} already PAID — idempotent skip`);
      return { RspCode: '02', Message: 'Order already confirmed' };
    }

    if (booking.status !== EBookingStatus.PENDING) {
      this.logger.warn(
        `VNPay IPN: ${orderId} has status=${booking.status} — ignore`,
      );
      return { RspCode: '02', Message: 'Order already processed' };
    }

    // VNPay chuẩn yêu cầu cả vnp_ResponseCode và vnp_TransactionStatus đều bằng '00'
    if (responseCode === '00' && transactionStatus === '00') {
      await this.confirmPaymentSuccess(
        booking.id,
        EPaymentMethod.VNPAY,
        transId,
        EPaymentChannel.ONLINE,
      );
    } else {
      await this.markPaymentFailed(booking.id);
      this.logger.warn(
        `VNPay IPN: payment failed for ${orderId}, responseCode=${responseCode}, txStatus=${transactionStatus}`,
      );
    }

    return { RspCode: '00', Message: 'Confirm Success' };
  }

  // ─── PAYPAL CAPTURE & CANCEL ──────────────────────────────────────────

  /**
   * Xác thực token PayPal khớp với gatewayOrderId trước khi gọi capture,
   * sau đó đối chiếu số tiền USD, tiền tệ và reference_id trước khi xác nhận đơn PAID.
   */
  async capturePayPalOrder(
    bookingCode: string,
    paypalToken?: string,
  ): Promise<string> {
    const booking = await this.bookingRepository.findOne({
      where: { bookingCode },
      relations: ['payment'],
    });
    if (!booking) {
      this.logger.warn(
        `PayPal capture: booking not found for bookingCode=${bookingCode}`,
      );
      return bookingCode;
    }

    if (booking.status === EBookingStatus.PAID) {
      return bookingCode;
    }
    if (booking.status !== EBookingStatus.PENDING) {
      return bookingCode;
    }

    const paypalOrderId = booking.payment?.gatewayOrderId;
    if (!paypalOrderId || !paypalToken || paypalToken !== paypalOrderId) {
      this.logger.warn(
        `PayPal capture: invalid token for booking ${bookingCode}`,
      );
      return bookingCode;
    }

    const captureResult = await this.paypalService.captureOrder(paypalOrderId);
    const expectedUsd = this.paypalService.convertVndToUsd(booking.totalAmount);

    const isAmountValid =
      captureResult.completed &&
      captureResult.currencyCode === 'USD' &&
      captureResult.capturedAmount === expectedUsd &&
      (!captureResult.referenceId || captureResult.referenceId === bookingCode);

    if (isAmountValid) {
      await this.confirmPaymentSuccess(
        booking.id,
        EPaymentMethod.PAYPAL,
        paypalOrderId,
        EPaymentChannel.ONLINE,
      );
    } else {
      this.logger.warn(
        `PayPal capture validation failed for ${bookingCode}: expected=${expectedUsd} USD, got=${captureResult.capturedAmount ?? 'null'} ${captureResult.currencyCode ?? ''}`,
      );
      await this.markPaymentFailed(booking.id);
    }

    return bookingCode;
  }

  /**
   * Hủy đơn PayPal chỉ khi query token từ PayPal khớp đúng gatewayOrderId đã lưu,
   * ngăn chặn kẻ lạ đoán bookingCode để phá hủy đơn của khách hàng.
   */
  async cancelPayPalOrder(
    bookingCode: string,
    paypalToken?: string,
  ): Promise<void> {
    const booking = await this.bookingRepository.findOne({
      where: { bookingCode },
      relations: ['payment'],
    });
    if (!booking || booking.status !== EBookingStatus.PENDING) {
      return;
    }

    const expectedOrderId = booking.payment?.gatewayOrderId;
    if (!expectedOrderId || !paypalToken || paypalToken !== expectedOrderId) {
      this.logger.warn(
        `PayPal cancel rejected due to mismatched token for ${bookingCode}`,
      );
      return;
    }

    await this.markPaymentFailed(booking.id);
  }

  // ─── CONFIRM PAYMENT SUCCESS (1 POSTGRESQL TRANSACTION DUY NHẤT) ──────

  /**
   * Xác nhận đơn hàng đã thanh toán thành công trong 1 PostgreSQL Transaction duy nhất:
   * khóa Booking -> cập nhật PAID & Payment SUCCESS -> xuất vé idempotent -> cộng điểm tích lũy.
   * Sau commit mới giải phóng Redis lock theo owner và gửi email QR + thông báo realtime.
   */
  private async confirmPaymentSuccess(
    bookingId: number,
    method: EPaymentMethod,
    transactionCode: string,
    channel: EPaymentChannel,
  ): Promise<void> {
    let issuedTickets: Ticket[] = [];
    let releasedShowtimeId = 0;
    let releasedSeatIds: number[] = [];
    let releasedHolderId: number | null = null;
    let paidBookingCode = '';
    let paidUserId: number | null = null;
    let pointsEarned = 0;
    let didTransitionToPaid = false;

    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
      // Bước 1: Khóa hàng Booking bằng pessimistic_write (tách khỏi LEFT JOIN để chuẩn PostgreSQL)
      const lockedBooking = await queryRunner.manager.findOne(Booking, {
        where: { id: bookingId },
        lock: { mode: 'pessimistic_write' },
      });

      if (!lockedBooking) {
        throw new CustomException(
          HttpStatus.NOT_FOUND,
          'BOOKING_NOT_FOUND',
          'Không tìm thấy đơn đặt vé',
        );
      }

      // Idempotency: nếu IPN khác đã xác nhận PAID trước đó thì kết thúc an toàn
      if (lockedBooking.status === EBookingStatus.PAID) {
        await queryRunner.commitTransaction();
        return;
      }

      // Chống ghi đè đơn đã EXPIRED hoặc CANCELLED thành PAID
      if (lockedBooking.status !== EBookingStatus.PENDING) {
        this.logger.warn(
          `Bỏ qua xác nhận thanh toán cho đơn ${lockedBooking.bookingCode} vì trạng thái hiện tại là ${lockedBooking.status}`,
        );
        await queryRunner.rollbackTransaction();
        return;
      }

      // Bước 2: Cập nhật trạng thái Booking -> PAID và Payment -> SUCCESS
      await queryRunner.manager.update(
        Booking,
        { id: lockedBooking.id },
        { status: EBookingStatus.PAID },
      );

      const existingPayment = await queryRunner.manager.findOne(Payment, {
        where: { bookingId: lockedBooking.id },
      });
      const transCode = `TXN-${transactionCode}-${Date.now().toString(36).toUpperCase()}`;

      if (existingPayment) {
        await queryRunner.manager.update(
          Payment,
          { id: existingPayment.id },
          {
            status: EPaymentStatus.SUCCESS,
            method,
            channel,
            amount: lockedBooking.totalAmount,
            transactionCode: transCode,
            paymentDate: new Date(),
          },
        );
      } else {
        const paymentEntity = queryRunner.manager.create(Payment, {
          bookingId: lockedBooking.id,
          method,
          channel,
          amount: lockedBooking.totalAmount,
          status: EPaymentStatus.SUCCESS,
          transactionCode: transCode,
          paymentDate: new Date(),
        });
        await queryRunner.manager.save(Payment, paymentEntity);
      }

      // Bước 3: Xuất vé điện tử (idempotent) ngay trong transaction để đảm bảo đã PAID là luôn có vé
      issuedTickets = await this.ticketService.generateTicketsWithManager(
        queryRunner.manager,
        lockedBooking,
      );

      // Bước 4: Cộng điểm tích lũy ngay trong transaction với tên cột quoted "loyaltyPoints" chuẩn PostgreSQL
      pointsEarned = Math.floor(lockedBooking.totalAmount * LOYALTY_EARN_RATE);
      if (pointsEarned > 0 && lockedBooking.userId) {
        await queryRunner.manager
          .createQueryBuilder()
          .update(User)
          .set({ loyaltyPoints: () => '"loyaltyPoints" + :pointsEarned' })
          .where('id = :userId', {
            userId: lockedBooking.userId,
            pointsEarned,
          })
          .execute();
      }

      releasedShowtimeId = lockedBooking.showtimeId;
      releasedSeatIds = issuedTickets.map((ticket) => ticket.seatId);
      releasedHolderId = lockedBooking.staffId ?? lockedBooking.userId ?? null;
      paidBookingCode = lockedBooking.bookingCode;
      paidUserId = lockedBooking.userId ?? null;
      didTransitionToPaid = true;

      await queryRunner.commitTransaction();
    } catch (error) {
      await queryRunner.rollbackTransaction();
      this.logger.error(
        `confirmPaymentSuccess thất bại cho booking #${bookingId}`,
        error instanceof Error ? error.stack : undefined,
      );
      throw error;
    } finally {
      await queryRunner.release();
    }

    if (!didTransitionToPaid) {
      return;
    }

    // Bước 5: Tác vụ hậu kỳ ngoài transaction (nhả Redis lock theo owner, gửi email QR inline, thông báo realtime)
    try {
      if (releasedSeatIds.length > 0 && releasedHolderId) {
        await this.redisService.releaseSeatsByOwner(
          releasedShowtimeId,
          releasedSeatIds,
          releasedHolderId,
        );
      }
      await this.broadcastSeatUpdate(releasedShowtimeId);

      const fullBooking = await this.bookingRepository.findOne({
        where: { id: bookingId },
        relations: [
          'showtime',
          'showtime.movie',
          'showtime.room',
          'showtime.room.cinema',
          'user',
        ],
      });

      if (fullBooking?.user?.email && issuedTickets.length > 0) {
        const emailTickets = issuedTickets
          .filter((t): t is Ticket & { qrCode: string } => Boolean(t.qrCode))
          .map((t) => ({
            qrCode: t.qrCode,
            seatLabel: t.seat
              ? t.seat.label || `${t.seat.row}${t.seat.number}`
              : `#${t.seatId}`,
          }));

        await this.mailService.sendBookingConfirmationEmail({
          toEmail: fullBooking.user.email,
          customerName: fullBooking.user.fullName || fullBooking.user.email,
          bookingCode: fullBooking.bookingCode,
          movieTitle: fullBooking.showtime?.movie?.title ?? 'Phim',
          cinemaName: fullBooking.showtime?.room?.cinema?.name ?? 'Rạp chiếu',
          roomName: fullBooking.showtime?.room?.name ?? 'Phòng chiếu',
          showtimeStart: fullBooking.showtime?.publicStartTime ?? new Date(),
          seatLabels: emailTickets.map((t) => t.seatLabel),
          totalAmount: fullBooking.totalAmount,
          tickets: emailTickets,
        });
      }

      if (paidUserId) {
        const pointsText =
          pointsEarned > 0
            ? ` Bạn được cộng +${pointsEarned.toLocaleString('vi-VN')} điểm tích lũy!`
            : '';
        this.eventEmitter.emit('notification.create', {
          userId: paidUserId,
          subject: 'Thanh toán thành công',
          content: `Đơn hàng ${paidBookingCode} đã thanh toán thành công. Vé điện tử kèm mã QR đã sẵn sàng.${pointsText}`,
          type: ENotificationType.TICKET_CONFIRM,
          link: '/booking-history',
        });
      }
    } catch (postError) {
      // Không ném lỗi hậu kỳ làm hỏng IPN response sau khi giao dịch thanh toán đã commit an toàn
      this.logger.error(
        `Lỗi tác vụ hậu kỳ sau thanh toán cho đơn ${paidBookingCode}`,
        postError instanceof Error ? postError.stack : undefined,
      );
    }
  }

  // ─── MARK PAYMENT FAILED / EXPIRED (TRANSACTION + HOÀN TÀI NGUYÊN) ────

  /**
   * Chuyển đơn PENDING sang CANCELLED hoặc EXPIRED trong 1 PostgreSQL Transaction có khóa ghi:
   * đảm bảo không bao giờ ghi đè đơn PAID, không hoàn trùng điểm, đồng thời hoàn đủ SeatHold,
   * điểm tích lũy, lượt khuyến mãi và tồn kho bắp nước.
   */
  private async markPaymentFailed(
    bookingId: number,
    targetStatus: EBookingStatus.CANCELLED | EBookingStatus.EXPIRED = EBookingStatus.CANCELLED,
  ): Promise<boolean> {
    let releasedShowtimeId = 0;
    let releasedSeatIds: number[] = [];
    let releasedHolderId: number | null = null;
    let bookingCode = '';
    let notifyUserId: number | null = null;
    let refundedPoints = 0;
    let didTransition = false;

    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
      const lockedBooking = await queryRunner.manager.findOne(Booking, {
        where: { id: bookingId },
        lock: { mode: 'pessimistic_write' },
      });

      // Chỉ xử lý đúng 1 lần khi đơn còn PENDING (ngăn ghi đè PAID và ngăn hoàn trùng điểm/kho)
      if (!lockedBooking || lockedBooking.status !== EBookingStatus.PENDING) {
        await queryRunner.commitTransaction();
        return false;
      }

      const [existingPayment, seatHolds, bookingConcessions] =
        await Promise.all([
          queryRunner.manager.findOne(Payment, {
            where: { bookingId: lockedBooking.id },
          }),
          queryRunner.manager.find(SeatHold, {
            where: { bookingId: lockedBooking.id },
          }),
          queryRunner.manager.find(BookingConcession, {
            where: { bookingId: lockedBooking.id },
          }),
        ]);

      await queryRunner.manager.update(
        Booking,
        { id: lockedBooking.id },
        { status: targetStatus },
      );

      if (existingPayment && existingPayment.status !== EPaymentStatus.SUCCESS) {
        await queryRunner.manager.update(
          Payment,
          { id: existingPayment.id },
          { status: EPaymentStatus.FAILED },
        );
      }

      const seatHoldIds = seatHolds
        .filter((h) => h.status !== ESeatHoldStatus.RELEASED)
        .map((h) => h.id);
      if (seatHoldIds.length > 0) {
        await queryRunner.manager.update(
          SeatHold,
          { id: In(seatHoldIds) },
          { status: ESeatHoldStatus.RELEASED },
        );
      }

      if (lockedBooking.userId && lockedBooking.pointsUsed > 0) {
        await queryRunner.manager
          .createQueryBuilder()
          .update(User)
          .set({ loyaltyPoints: () => '"loyaltyPoints" + :pointsUsed' })
          .where('id = :userId', {
            userId: lockedBooking.userId,
            pointsUsed: lockedBooking.pointsUsed,
          })
          .execute();
      }

      if (lockedBooking.promotionId) {
        await queryRunner.manager
          .createQueryBuilder()
          .update(Promotion)
          .set({ usedCount: () => 'GREATEST("usedCount" - 1, 0)' })
          .where('id = :promotionId', {
            promotionId: lockedBooking.promotionId,
          })
          .execute();
      }

      // Hoàn tồn kho bắp nước theo productId tăng dần chống deadlock
      const sortedConcessions = [...bookingConcessions].sort(
        (a, b) => a.productId - b.productId,
      );
      for (const item of sortedConcessions) {
        await queryRunner.manager
          .createQueryBuilder()
          .update(ConcessionProduct)
          .set({ stockQuantity: () => '"stockQuantity" + :qty' })
          .where('id = :id', { id: item.productId, qty: item.quantity })
          .execute();
      }

      releasedShowtimeId = lockedBooking.showtimeId;
      releasedSeatIds = seatHolds.map((h) => h.seatId);
      releasedHolderId = lockedBooking.staffId ?? lockedBooking.userId ?? null;
      bookingCode = lockedBooking.bookingCode;
      notifyUserId = lockedBooking.userId ?? null;
      refundedPoints = lockedBooking.pointsUsed;
      didTransition = true;

      await queryRunner.commitTransaction();
    } catch (error) {
      await queryRunner.rollbackTransaction();
      this.logger.error(
        `Chuyển trạng thái ${targetStatus} thất bại cho booking #${bookingId}`,
        error instanceof Error ? error.stack : undefined,
      );
      return false;
    } finally {
      await queryRunner.release();
    }

    if (!didTransition) {
      return false;
    }

    if (releasedSeatIds.length > 0 && releasedHolderId) {
      await this.redisService.releaseSeatsByOwner(
        releasedShowtimeId,
        releasedSeatIds,
        releasedHolderId,
      );
    }
    await this.broadcastSeatUpdate(releasedShowtimeId);

    if (notifyUserId) {
      const isExpired = targetStatus === EBookingStatus.EXPIRED;
      const pointsText =
        refundedPoints > 0
          ? ` Điểm tích lũy đã được hoàn trả (${refundedPoints.toLocaleString('vi-VN')} điểm).`
          : '';
      this.eventEmitter.emit('notification.create', {
        userId: notifyUserId,
        subject: isExpired ? 'Đơn hàng hết hạn' : 'Thanh toán thất bại',
        content: isExpired
          ? `Đơn hàng ${bookingCode} đã bị hủy do quá thời gian thanh toán. Vui lòng đặt lại vé.${pointsText}`
          : `Đơn hàng ${bookingCode} đã bị hủy do thanh toán thất bại. Vui lòng thử lại.${pointsText}`,
        type: ENotificationType.PAYMENT_FAILED,
        link: '/booking-history',
      });
    }

    return true;
  }

  // ─── CRON: HỦY ĐƠN PENDING QUÁ HẠN & DỌN SEAT_HOLD MỒ CÔI ─────────────

  /**
   * Chạy mỗi phút có distributed lock trên Redis để hủy các đơn PENDING quá hạn
   * và dọn các SeatHold(HOLDING) đã hết hạn không gắn đơn đặt vé.
   */
  @Cron('*/1 * * * *')
  async expireOverdueBookings(): Promise<void> {
    const lockToken = randomUUID();
    const hasLock = await this.redisService.acquireLock(
      EXPIRE_CRON_LOCK_KEY,
      lockToken,
      EXPIRE_CRON_LOCK_TTL_SECONDS,
    );
    if (!hasLock) {
      return;
    }

    try {
      const now = new Date();

      // Bước 1: Chỉ truy vấn các đơn PENDING đã quá expiredAt tận dụng Composite Index (status, expiredAt)
      const overdueBookings = await this.bookingRepository.find({
        where: {
          status: EBookingStatus.PENDING,
          expiredAt: LessThan(now),
        },
        select: ['id', 'bookingCode'],
      });

      if (overdueBookings.length > 0) {
        this.logger.log(
          `Cron: đang xử lý hết hạn cho ${overdueBookings.length} đơn PENDING`,
        );
        for (const booking of overdueBookings) {
          await this.markPaymentFailed(booking.id, EBookingStatus.EXPIRED);
        }
      }

      // Bước 2: Dọn các bản ghi SeatHold(HOLDING) quá hạn mà khách chưa tạo booking (chống bóng ma khóa ghế)
      const staleHolds = await this.seatHoldRepository.find({
        where: {
          status: ESeatHoldStatus.HOLDING,
          expiredAt: LessThan(now),
        },
        select: ['id', 'showtimeId'],
      });

      if (staleHolds.length > 0) {
        const staleHoldIds = staleHolds.map((h) => h.id);
        const affectedShowtimeIds = [
          ...new Set(staleHolds.map((h) => h.showtimeId)),
        ];

        await this.seatHoldRepository.update(
          { id: In(staleHoldIds), status: ESeatHoldStatus.HOLDING },
          { status: ESeatHoldStatus.RELEASED },
        );

        for (const showtimeId of affectedShowtimeIds) {
          await this.broadcastSeatUpdate(showtimeId);
        }
      }
    } finally {
      await this.redisService.releaseLock(EXPIRE_CRON_LOCK_KEY, lockToken);
    }
  }

  // ─── PRIVATE HELPERS ──────────────────────────────────────────────────

  private assertCanOperateBooking(
    booking: Booking,
    currentUser: IAuthenticatedUser,
  ): void {
    const isAuthorized =
      booking.userId === currentUser.id ||
      booking.staffId === currentUser.id ||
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
    currentUser: IAuthenticatedUser,
  ): void {
    const isOwner =
      booking.userId === currentUser.id || booking.staffId === currentUser.id;
    const isOperator =
      currentUser.role === EUserRole.ADMIN ||
      currentUser.role === EUserRole.STAFF;

    if (!isOwner && !isOperator) {
      throw new CustomException(
        HttpStatus.FORBIDDEN,
        'FORBIDDEN',
        'Bạn không có quyền xem trạng thái thanh toán của đơn này',
      );
    }
  }

  private toPaymentStatusResponse(booking: Booking): IPaymentStatusResponse {
    let statusForFrontend: 'PENDING' | 'PAID' | 'FAILED' | 'EXPIRED';

    switch (booking.status) {
      case EBookingStatus.PAID:
        statusForFrontend = 'PAID';
        break;
      case EBookingStatus.EXPIRED:
        statusForFrontend = 'EXPIRED';
        break;
      case EBookingStatus.CANCELLED:
        statusForFrontend = 'FAILED';
        break;
      default:
        statusForFrontend =
          booking.payment?.status === EPaymentStatus.FAILED
            ? 'FAILED'
            : 'PENDING';
    }

    return {
      bookingId: booking.id,
      bookingCode: booking.bookingCode,
      status: statusForFrontend,
      paymentMethod: booking.payment?.method,
      transactionCode: booking.payment?.transactionCode,
      paymentDate: booking.payment?.paymentDate,
    };
  }

  private async broadcastSeatUpdate(showtimeId: number): Promise<void> {
    const heldSeatIds = await this.redisService.getHeldSeatIds(showtimeId);
    const confirmedHolds = await this.seatHoldRepository.find({
      where: { showtimeId, status: ESeatHoldStatus.CONFIRMED },
      select: ['seatId'],
    });
    const bookedSeatIds = confirmedHolds.map((h) => h.seatId);
    this.seatGateway.emitSeatUpdate(showtimeId, heldSeatIds, bookedSeatIds);
  }
}
