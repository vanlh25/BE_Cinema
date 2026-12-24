import { HttpStatus } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Test, TestingModule } from '@nestjs/testing';
import { getDataSourceToken, getRepositoryToken } from '@nestjs/typeorm';
import * as crypto from 'crypto';
import { ENV_VARS } from '../../constants/env.constants';
import { CustomException } from '../../core/exceptions/custom.exception';
import { IAuthenticatedUser } from '../../core/security/jwt/jwt-payload.interface';
import { Booking } from '../booking/entities/booking.entity';
import { SeatHold } from '../booking/entities/seat-hold.entity';
import { EBookingSource, EBookingStatus } from '../booking/enums/booking.enum';
import { SeatGateway } from '../booking/seat.gateway';
import { MailService } from '../mails/mail.service';
import { RedisService } from '../redis/redis.service';
import { TicketService } from '../ticket/ticket.service';
import { EUserRole, EUserStatus } from '../users/enums/user.enum';
import { Payment } from './entities/payment.entity';
import { EPaymentMethod, EPaymentStatus } from './enums/payment.enum';
import { PaymentService } from './payment.service';
import { RefundService } from './services/refund.service';
import { MomoService } from './services/momo.service';
import { PaypalService } from './services/paypal.service';
import { VnpayService } from './services/vnpay.service';

describe('PaymentService & Signature Verification', () => {
  let paymentService: PaymentService;
  let refundServiceMock: { recordLatePayment: jest.Mock };
  let momoService: MomoService;
  let vnpayService: VnpayService;
  let paypalServiceMock: {
    buildPaymentUrl: jest.Mock;
    captureOrder: jest.Mock;
    convertVndToUsd: jest.Mock;
  };
  let bookingRepoMock: { findOne: jest.Mock; find: jest.Mock };
  let paymentRepoMock: { findOne: jest.Mock };
  let seatHoldRepoMock: { find: jest.Mock; update: jest.Mock };
  let ticketServiceMock: { generateTicketsWithManager: jest.Mock };
  let redisServiceMock: {
    releaseSeatsByOwner: jest.Mock;
    getHeldSeatIds: jest.Mock;
    acquireLock: jest.Mock;
    releaseLock: jest.Mock;
  };
  let seatGatewayMock: { emitSeatUpdate: jest.Mock };
  let mailServiceMock: { sendBookingConfirmationEmail: jest.Mock };
  let eventEmitterMock: { emit: jest.Mock };
  let queryRunnerMock: {
    connect: jest.Mock;
    startTransaction: jest.Mock;
    commitTransaction: jest.Mock;
    rollbackTransaction: jest.Mock;
    release: jest.Mock;
    manager: {
      findOne: jest.Mock;
      find: jest.Mock;
      create: jest.Mock;
      save: jest.Mock;
      update: jest.Mock;
      createQueryBuilder: jest.Mock;
    };
  };

  const customerUser: IAuthenticatedUser = {
    id: 11,
    email: 'buyer@example.com',
    fullName: 'Khách Mua',
    role: EUserRole.CUSTOMER,
    status: EUserStatus.ACTIVE,
    loyaltyPoints: 0,
  };

  const envMap: Record<string, string> = {
    [ENV_VARS.MOMO_PARTNER_CODE]: 'MOMO_PARTNER',
    [ENV_VARS.MOMO_ACCESS_KEY]: 'momo_access_key',
    [ENV_VARS.MOMO_SECRET_KEY]: 'momo_secret_key',
    [ENV_VARS.VNP_TMN_CODE]: 'VNP_TMN_01',
    [ENV_VARS.VNP_HASH_SECRET]: 'vnp_secret_hash_key',
    [ENV_VARS.VNP_URL]: 'https://sandbox.vnpayment.vn/paymentv2/vpcpay.html',
    [ENV_VARS.VNP_RETURN_URL]: 'http://localhost:3000/payments/vnpay-return',
  };

  beforeEach(async () => {
    refundServiceMock = { recordLatePayment: jest.fn() };
    const configMock = {
      get: jest.fn((key: string) => envMap[key]),
    } as unknown as ConfigService;

    momoService = new MomoService(configMock);
    vnpayService = new VnpayService(configMock);
    paypalServiceMock = {
      buildPaymentUrl: jest.fn(),
      captureOrder: jest.fn(),
      convertVndToUsd: jest.fn((vnd: number) => (vnd / 25000).toFixed(2)),
    };

    bookingRepoMock = { findOne: jest.fn(), find: jest.fn() };
    paymentRepoMock = { findOne: jest.fn() };
    seatHoldRepoMock = { find: jest.fn().mockResolvedValue([]), update: jest.fn() };
    ticketServiceMock = {
      generateTicketsWithManager: jest.fn().mockResolvedValue([]),
    };
    redisServiceMock = {
      releaseSeatsByOwner: jest.fn().mockResolvedValue(1),
      getHeldSeatIds: jest.fn().mockResolvedValue([]),
      acquireLock: jest.fn().mockResolvedValue(true),
      releaseLock: jest.fn().mockResolvedValue(undefined),
    };
    seatGatewayMock = { emitSeatUpdate: jest.fn() };
    mailServiceMock = {
      sendBookingConfirmationEmail: jest.fn().mockResolvedValue(undefined),
    };
    eventEmitterMock = { emit: jest.fn() };

    const qbMock = {
      update: jest.fn().mockReturnThis(),
      set: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      execute: jest.fn().mockResolvedValue({ affected: 1 }),
    };

    queryRunnerMock = {
      connect: jest.fn().mockResolvedValue(undefined),
      startTransaction: jest.fn().mockResolvedValue(undefined),
      commitTransaction: jest.fn().mockResolvedValue(undefined),
      rollbackTransaction: jest.fn().mockResolvedValue(undefined),
      release: jest.fn().mockResolvedValue(undefined),
      manager: {
        findOne: jest.fn(),
        find: jest.fn().mockResolvedValue([]),
        create: jest.fn((_e: unknown, d: unknown) => d),
        save: jest.fn((_e: unknown, d: unknown) => Promise.resolve(d)),
        update: jest.fn().mockResolvedValue({ affected: 1 }),
        createQueryBuilder: jest.fn().mockReturnValue(qbMock),
      },
    };

    const dataSourceMock = {
      createQueryRunner: jest.fn().mockReturnValue(queryRunnerMock),
      transaction: jest.fn(async (cb: (m: unknown) => Promise<void>) =>
        cb(queryRunnerMock.manager),
      ),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        PaymentService,
        { provide: RefundService, useValue: refundServiceMock },
        { provide: getRepositoryToken(Payment), useValue: paymentRepoMock },
        { provide: getRepositoryToken(Booking), useValue: bookingRepoMock },
        { provide: getRepositoryToken(SeatHold), useValue: seatHoldRepoMock },
        { provide: getDataSourceToken(), useValue: dataSourceMock },
        { provide: MomoService, useValue: momoService },
        { provide: VnpayService, useValue: vnpayService },
        { provide: PaypalService, useValue: paypalServiceMock },
        { provide: TicketService, useValue: ticketServiceMock },
        { provide: RedisService, useValue: redisServiceMock },
        { provide: SeatGateway, useValue: seatGatewayMock },
        { provide: EventEmitter2, useValue: eventEmitterMock },
        { provide: MailService, useValue: mailServiceMock },
      ],
    }).compile();

    paymentService = module.get<PaymentService>(PaymentService);
  });

  describe('MomoService.verifyIpnSignature', () => {
    it('xác minh thành công chữ ký HMAC-SHA256 hợp lệ và từ chối nếu sai partnerCode', () => {
      const basePayload = {
        partnerCode: 'MOMO_PARTNER',
        orderId: 'BK-001',
        requestId: 'REQ-1',
        amount: 100000,
        orderInfo: 'Thanh toan',
        orderType: 'momo_wallet',
        transId: 99999,
        resultCode: 0,
        message: 'Success',
        payType: 'qr',
        responseTime: 1700000000,
        extraData: '',
      };

      const rawSig = [
        `accessKey=${envMap[ENV_VARS.MOMO_ACCESS_KEY]}`,
        `amount=${basePayload.amount}`,
        `extraData=${basePayload.extraData}`,
        `message=${basePayload.message}`,
        `orderId=${basePayload.orderId}`,
        `orderInfo=${basePayload.orderInfo}`,
        `orderType=${basePayload.orderType}`,
        `partnerCode=${basePayload.partnerCode}`,
        `payType=${basePayload.payType}`,
        `requestId=${basePayload.requestId}`,
        `responseTime=${basePayload.responseTime}`,
        `resultCode=${basePayload.resultCode}`,
        `transId=${basePayload.transId}`,
      ].join('&');

      const validSignature = crypto
        .createHmac('sha256', envMap[ENV_VARS.MOMO_SECRET_KEY])
        .update(rawSig)
        .digest('hex');

      expect(
        momoService.verifyIpnSignature({
          ...basePayload,
          signature: validSignature,
        }),
      ).toBe(true);

      expect(
        momoService.verifyIpnSignature({
          ...basePayload,
          partnerCode: 'WRONG_PARTNER',
          signature: validSignature,
        }),
      ).toBe(false);
    });
  });

  describe('processVnpayIPN', () => {
    const signVnpayQuery = (params: Record<string, string>) => {
      const keys = Object.keys(params).sort();
      const signData = keys
        .map(
          (k) =>
            `${encodeURIComponent(k)}=${encodeURIComponent(params[k]).replace(/%20/g, '+')}`,
        )
        .join('&');
      const secureHash = crypto
        .createHmac('sha512', envMap[ENV_VARS.VNP_HASH_SECRET])
        .update(Buffer.from(signData, 'utf-8'))
        .digest('hex');
      return { ...params, vnp_SecureHash: secureHash };
    };

    it('trả RspCode=97 nếu chữ ký VNPay bị giả mạo', async () => {
      const res = await paymentService.processVnpayIPN({
        vnp_TmnCode: 'VNP_TMN_01',
        vnp_TxnRef: 'BK-001',
        vnp_Amount: '10000000',
        vnp_SecureHash: 'fake_hash',
      });

      expect(res.RspCode).toBe('97');
    });

    it('trả RspCode=04 nếu số tiền VNPay gửi về không khớp totalAmount trong DB', async () => {
      const signed = signVnpayQuery({
        vnp_TmnCode: 'VNP_TMN_01',
        vnp_TxnRef: 'BK-001',
        vnp_Amount: '5000000', // 50.000đ thay vì 100.000đ
        vnp_ResponseCode: '00',
        vnp_TransactionStatus: '00',
        vnp_TransactionNo: '12345',
      });

      bookingRepoMock.findOne.mockResolvedValue({
        id: 1,
        bookingCode: 'BK-001',
        totalAmount: 100000,
        status: EBookingStatus.PENDING,
      });

      const res = await paymentService.processVnpayIPN(signed);

      expect(res.RspCode).toBe('04');
      expect(ticketServiceMock.generateTicketsWithManager).not.toHaveBeenCalled();
    });

    it('bỏ qua idempotent (RspCode=02) nếu đơn đã PAID từ lần IPN trước', async () => {
      const signed = signVnpayQuery({
        vnp_TmnCode: 'VNP_TMN_01',
        vnp_TxnRef: 'BK-001',
        vnp_Amount: '10000000',
        vnp_ResponseCode: '00',
        vnp_TransactionStatus: '00',
        vnp_TransactionNo: '12345',
      });

      bookingRepoMock.findOne.mockResolvedValue({
        id: 1,
        bookingCode: 'BK-001',
        totalAmount: 100000,
        status: EBookingStatus.PAID,
      });

      const res = await paymentService.processVnpayIPN(signed);

      expect(res.RspCode).toBe('02');
      expect(queryRunnerMock.startTransaction).not.toHaveBeenCalled();
    });
  });

  describe('late payments and VNPay link lifetime', () => {
    it('records a successful MoMo payment that arrives after the order was cancelled', async () => {
      jest.spyOn(momoService, 'verifyIpnSignature').mockReturnValue(true);
      bookingRepoMock.findOne.mockResolvedValue({
        id: 7,
        totalAmount: 90000,
        status: EBookingStatus.CANCELLED,
      });

      await paymentService.processMoMoIPN({
        orderId: 'BK7',
        amount: 90000,
        resultCode: 0,
        transId: 555,
      } as unknown as Parameters<PaymentService['processMoMoIPN']>[0]);

      expect(refundServiceMock.recordLatePayment).toHaveBeenCalledWith(
        7,
        EPaymentMethod.MOMO,
        '555',
      );
    });

    it('never lets the VNPay link outlive the booking', () => {
      const expiresAt = new Date('2030-01-01T10:00:00.000Z');
      jest.useFakeTimers().setSystemTime(new Date('2030-01-01T09:56:00.000Z'));

      const url = vnpayService.buildPaymentUrl('BK7', 90000, '127.0.0.1', expiresAt);

      expect(url).toContain('vnp_ExpireDate=20300101170000');
      jest.useRealTimers();
    });
  });

  describe('PayPal Security & createPaymentUrl', () => {
    it('chặn hủy đơn PayPal nếu token không khớp gatewayOrderId', async () => {
      bookingRepoMock.findOne.mockResolvedValue({
        id: 2,
        bookingCode: 'BK-PP-1',
        status: EBookingStatus.PENDING,
        payment: { gatewayOrderId: 'PAYPAL-REAL-ORDER' },
      });

      await paymentService.cancelPayPalOrder('BK-PP-1', 'ATTACKER-FAKE-TOKEN');

      expect(queryRunnerMock.startTransaction).not.toHaveBeenCalled();
    });

    it('chặn khách hàng thường chọn thanh toán CASH (403)', async () => {
      bookingRepoMock.findOne.mockResolvedValue({
        id: 3,
        userId: customerUser.id,
        bookingCode: 'BK-003',
        totalAmount: 120000,
        status: EBookingStatus.PENDING,
        source: EBookingSource.ONLINE,
        expiredAt: new Date(Date.now() + 300000),
        payment: null,
      });

      await expect(
        paymentService.createPaymentUrl(
          customerUser,
          { bookingId: 3, method: EPaymentMethod.CASH },
          '127.0.0.1',
        ),
      ).rejects.toMatchObject({ status: HttpStatus.FORBIDDEN });
    });

    it('không trả lại payUrl cũ nếu số tiền đơn hàng đã thay đổi sau khi thêm bắp nước', async () => {
      bookingRepoMock.findOne.mockResolvedValue({
        id: 4,
        userId: customerUser.id,
        bookingCode: 'BK-004',
        totalAmount: 200000,
        status: EBookingStatus.PENDING,
        source: EBookingSource.ONLINE,
        expiredAt: new Date(Date.now() + 300000),
        payment: {
          id: 99,
          method: EPaymentMethod.PAYPAL,
          amount: 100000, // Số tiền cũ khác 200000
          status: EPaymentStatus.PENDING_PAYMENT,
          payUrl: 'https://old-link.example',
        },
      });
      paypalServiceMock.buildPaymentUrl.mockResolvedValue({
        approveUrl: 'https://new-link.example',
        paypalOrderId: 'PP-NEW-ID',
      });

      const res = await paymentService.createPaymentUrl(
        customerUser,
        { bookingId: 4, method: EPaymentMethod.PAYPAL },
        '127.0.0.1',
      );

      expect(paypalServiceMock.buildPaymentUrl).toHaveBeenCalledWith(
        'BK-004',
        200000,
      );
      expect(res.data?.payUrl).toBe('https://new-link.example');
    });

    it('từ chối khách hàng khác xem trạng thái thanh toán của đơn không thuộc sở hữu (IDOR 403)', async () => {
      bookingRepoMock.findOne.mockResolvedValue({
        id: 5,
        userId: 999,
        staffId: null,
        bookingCode: 'BK-005',
        status: EBookingStatus.PAID,
      });

      await expect(
        paymentService.getPaymentStatus(customerUser, 5),
      ).rejects.toBeInstanceOf(CustomException);
    });
  });
});
