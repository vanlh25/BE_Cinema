import { HttpStatus } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import { getDataSourceToken, getRepositoryToken } from '@nestjs/typeorm';
import * as crypto from 'crypto';
import { ENV_VARS } from '../../constants/env.constants';
import { CustomException } from '../../core/exceptions/custom.exception';
import { IAuthenticatedUser } from '../../core/security/jwt/jwt-payload.interface';
import { Booking } from '../booking/entities/booking.entity';
import { EBookingSource, EBookingStatus } from '../booking/enums/booking.enum';
import { RedisService } from '../redis/redis.service';
import { EUserRole, EUserStatus } from '../users/enums/user.enum';
import { PaymentTransaction } from './entities/payment-transaction.entity';
import { Payment } from './entities/payment.entity';
import {
  EGatewayState,
  EPaymentMethod,
  EPaymentStatus,
} from './enums/payment.enum';
import { PaymentService } from './payment.service';
import { MomoService } from './services/momo.service';
import { PaymentReconcileService } from './services/payment-reconcile.service';
import { PaymentSettlementService } from './services/payment-settlement.service';
import { PaypalService } from './services/paypal.service';
import { StripeService } from './services/stripe.service';
import { VnpayService } from './services/vnpay.service';

describe('PaymentService & Signature Verification', () => {
  let paymentService: PaymentService;
  let momoService: MomoService;
  let vnpayService: VnpayService;
  const paypal = { buildPaymentUrl: jest.fn() };
  const stripe = {
    createSession: jest.fn(),
    closeSession: jest.fn(),
    isCancelTokenValid: jest.fn(),
  };
  const bookingRepo = { findOne: jest.fn() };
  const transactionRepo = { findOne: jest.fn(), count: jest.fn() };
  const settlement = {
    confirmDirectPayment: jest.fn(),
    markAttemptFailed: jest.fn(),
  };
  const reconcile = {
    checkBooking: jest.fn(),
    checkBookingThrottled: jest.fn(),
    checkTransaction: jest.fn(),
    applyResult: jest.fn(),
  };
  const redis = { acquireLock: jest.fn(), releaseLock: jest.fn() };
  const manager = {
    findOne: jest.fn(),
    create: jest.fn((_e: unknown, data: unknown) => data),
    save: jest.fn(),
    update: jest.fn(),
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

  const pendingBooking = {
    id: 4,
    userId: customerUser.id,
    bookingCode: 'BK-004',
    totalAmount: 200000,
    status: EBookingStatus.PENDING,
    source: EBookingSource.ONLINE,
    expiredAt: new Date(Date.now() + 300000),
  };
  const attempt = {
    id: 5,
    bookingId: 4,
    amount: 100000,
    status: EPaymentStatus.PENDING_PAYMENT,
    gatewayOrderCode: 'BK-004-AAA',
    gatewayOrderId: 'PP-1',
    booking: { bookingCode: 'BK-004' },
  };

  beforeEach(async () => {
    jest.resetAllMocks();
    manager.create.mockImplementation((_e: unknown, data: unknown) => data);
    redis.acquireLock.mockResolvedValue(true);
    transactionRepo.count.mockResolvedValue(0);
    const config = {
      get: (key: string) => envMap[key],
    } as unknown as ConfigService;
    momoService = new MomoService(config);
    vnpayService = new VnpayService(config);

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        PaymentService,
        {
          provide: getRepositoryToken(PaymentTransaction),
          useValue: transactionRepo,
        },
        { provide: getRepositoryToken(Booking), useValue: bookingRepo },
        {
          provide: getDataSourceToken(),
          useValue: {
            transaction: (run: (m: unknown) => unknown) => run(manager),
          },
        },
        { provide: PaymentSettlementService, useValue: settlement },
        { provide: PaymentReconcileService, useValue: reconcile },
        { provide: MomoService, useValue: momoService },
        { provide: VnpayService, useValue: vnpayService },
        { provide: PaypalService, useValue: paypal },
        { provide: StripeService, useValue: stripe },
        { provide: RedisService, useValue: redis },
      ],
    }).compile();
    paymentService = module.get(PaymentService);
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

    const signedPayment = (amount = '10000000') =>
      signVnpayQuery({
        vnp_TmnCode: 'VNP_TMN_01',
        vnp_TxnRef: 'BK-004-AAA',
        vnp_Amount: amount,
        vnp_ResponseCode: '00',
        vnp_TransactionStatus: '00',
        vnp_TransactionNo: '12345',
      });

    it('trả RspCode=01 khi không có giao dịch', async () => {
      transactionRepo.findOne.mockResolvedValue(null);
      await expect(
        paymentService.processVnpayIPN(signedPayment()),
      ).resolves.toMatchObject({ RspCode: '01' });
    });

    it('báo lệch tiền (04) nhưng vẫn chuyển khoản tiền đi ghi nhận', async () => {
      transactionRepo.findOne.mockResolvedValue(attempt);
      await expect(
        paymentService.processVnpayIPN(signedPayment('5000000')),
      ).resolves.toMatchObject({ RspCode: '04' });
      expect(reconcile.applyResult).toHaveBeenCalledWith(attempt, {
        state: EGatewayState.PAID,
        amount: 50000,
        transactionCode: '12345',
      });
    });

    it.each([EPaymentStatus.SUCCESS, EPaymentStatus.REFUND_PENDING])(
      'trả 02 và không xử lý lại khi giao dịch đã %s',
      async (status) => {
        transactionRepo.findOne.mockResolvedValue({ ...attempt, status });
        await expect(
          paymentService.processVnpayIPN(signedPayment()),
        ).resolves.toMatchObject({ RspCode: '02' });
        expect(reconcile.applyResult).not.toHaveBeenCalled();
      },
    );

    it('xử lý trang quay về như IPN và trả mã đơn thật', async () => {
      transactionRepo.findOne.mockResolvedValue(attempt);
      await expect(
        paymentService.handleVnpayReturn(signedPayment()),
      ).resolves.toBe('BK-004');
      expect(reconcile.applyResult).toHaveBeenCalledTimes(1);
    });

    it('trang quay về giả chữ ký không đổi được gì', async () => {
      transactionRepo.findOne.mockResolvedValue(attempt);
      await paymentService.handleVnpayReturn({
        ...signedPayment(),
        vnp_SecureHash: 'x',
      });
      expect(reconcile.applyResult).not.toHaveBeenCalled();
    });
  });

  it('never lets the VNPay link outlive the booking', () => {
    jest.useFakeTimers().setSystemTime(new Date('2030-01-01T09:56:00.000Z'));
    const url = vnpayService.buildPaymentUrl(
      'BK7',
      90000,
      '127.0.0.1',
      new Date('2030-01-01T10:00:00.000Z'),
    );
    expect(url).toContain('vnp_ExpireDate=20300101170000');
    jest.useRealTimers();
  });

  describe('quay về từ cổng', () => {
    it('hỏi thẳng MoMo khi khách quay về, kể cả khi không có IPN', async () => {
      transactionRepo.findOne.mockResolvedValue(attempt);
      await expect(paymentService.handleMomoReturn('BK-004-AAA')).resolves.toBe(
        'BK-004',
      );
      expect(reconcile.checkTransaction).toHaveBeenCalledWith(attempt);
    });

    it('vẫn đưa khách về trang kết quả khi xử lý lỗi', async () => {
      transactionRepo.findOne.mockResolvedValue(attempt);
      reconcile.checkTransaction.mockRejectedValue(new Error('db'));
      await expect(paymentService.handleMomoReturn('BK-004-AAA')).resolves.toBe(
        'BK-004',
      );
    });

    it('chặn thao tác PayPal nếu token không khớp', async () => {
      transactionRepo.findOne.mockResolvedValue(attempt);
      await paymentService.handlePaypalCancel('BK-004-AAA', 'FAKE');
      await paymentService.handlePaypalReturn('BK-004-AAA', 'FAKE');
      expect(settlement.markAttemptFailed).not.toHaveBeenCalled();
      expect(reconcile.checkTransaction).not.toHaveBeenCalled();
      await paymentService.handlePaypalCancel('BK-004-AAA', 'PP-1');
      expect(settlement.markAttemptFailed).toHaveBeenCalledWith(5);
    });

    it('chỉ đóng trang Stripe khi yêu cầu hủy có mã đúng', async () => {
      const paid = {
        state: EGatewayState.PAID,
        amount: 200000,
        transactionCode: 'pi_1',
      };
      transactionRepo.findOne.mockResolvedValue(attempt);
      stripe.closeSession.mockResolvedValue(paid);
      stripe.isCancelTokenValid.mockReturnValueOnce(false);
      await paymentService.handleStripeCancel('BK-004-AAA', 'FAKE');
      expect(stripe.closeSession).not.toHaveBeenCalled();

      stripe.isCancelTokenValid.mockReturnValueOnce(true);
      await paymentService.handleStripeCancel('BK-004-AAA', 'OK');
      expect(stripe.closeSession).toHaveBeenCalledWith('PP-1', 'BK-004-AAA');
      // Khách kịp trả trước khi bấm quay lại thì vẫn phải ghi nhận tiền
      expect(reconcile.applyResult).toHaveBeenCalledWith(
        expect.objectContaining({ id: 5 }),
        paid,
      );
    });
  });

  describe('createPaymentUrl', () => {
    const pay = (method: EPaymentMethod) =>
      paymentService.createPaymentUrl(
        customerUser,
        { bookingId: 4, method },
        '127.0.0.1',
      );

    it('chặn khách hàng thường chọn thanh toán CASH (403)', async () => {
      bookingRepo.findOne.mockResolvedValue(pendingBooking);
      await expect(pay(EPaymentMethod.CASH)).rejects.toMatchObject({
        status: HttpStatus.FORBIDDEN,
      });
    });

    describe('đơn tại quầy', () => {
      const counterOrder = {
        ...pendingBooking,
        source: EBookingSource.OFFLINE,
        staffId: 7,
      };
      const staff = { ...customerUser, id: 7, role: EUserRole.STAFF };
      const collect = (method: EPaymentMethod, referenceCode?: string) =>
        paymentService.createPaymentUrl(
          staff,
          { bookingId: 4, method, referenceCode },
          '127.0.0.1',
        );

      beforeEach(() => bookingRepo.findOne.mockResolvedValue(counterOrder));

      it('chuyển khoản và thẻ phải có mã giao dịch, tiền mặt thì không', async () => {
        await expect(
          collect(EPaymentMethod.BANK_TRANSFER),
        ).rejects.toMatchObject({
          response: { error: { code: 'REFERENCE_CODE_REQUIRED' } },
        });
        await collect(EPaymentMethod.CASH, 'THUA');
        expect(settlement.confirmDirectPayment).toHaveBeenLastCalledWith(
          4,
          'CASH',
          expect.any(String),
          'COUNTER',
          200000,
          { staffId: 7, referenceCode: null },
        );
        await collect(EPaymentMethod.CARD, 'REF123');
        expect(settlement.confirmDirectPayment).toHaveBeenLastCalledWith(
          4,
          'CARD',
          expect.any(String),
          'COUNTER',
          200000,
          { staffId: 7, referenceCode: 'REF123' },
        );
      });

      it('khách gắn với đơn không tự xác nhận được, kể cả đơn 0 đồng', async () => {
        bookingRepo.findOne.mockResolvedValue({
          ...counterOrder,
          totalAmount: 0,
        });
        await expect(pay(EPaymentMethod.CASH)).rejects.toMatchObject({
          status: HttpStatus.FORBIDDEN,
        });
        expect(settlement.confirmDirectPayment).not.toHaveBeenCalled();
      });

      it('không mở cổng trực tuyến cho đơn tại quầy', async () => {
        await expect(collect(EPaymentMethod.MOMO)).rejects.toMatchObject({
          status: HttpStatus.FORBIDDEN,
        });
      });
    });

    it('mỗi lần mở VNPay dùng một mã giao dịch khác nhau', async () => {
      bookingRepo.findOne.mockResolvedValue(pendingBooking);
      manager.findOne.mockResolvedValue(pendingBooking);
      const first = await pay(EPaymentMethod.VNPAY);
      const second = await pay(EPaymentMethod.VNPAY);
      const ref = (url?: string) =>
        new URL(url ?? '').searchParams.get('vnp_TxnRef');
      expect(ref(first.data?.payUrl)).toMatch(/^BK-004-[0-9A-F]{6}$/);
      expect(ref(first.data?.payUrl)).not.toBe(ref(second.data?.payUrl));
    });

    it('dùng lại link cũ chỉ khi cùng cổng và cùng số tiền', async () => {
      bookingRepo.findOne.mockResolvedValue(pendingBooking);
      transactionRepo.findOne.mockResolvedValue({ payUrl: 'https://old' });
      await expect(pay(EPaymentMethod.PAYPAL)).resolves.toMatchObject({
        data: { payUrl: 'https://old' },
      });
      expect(transactionRepo.findOne).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            bookingId: 4,
            method: 'PAYPAL',
            amount: 200000,
            status: 'PENDING_PAYMENT',
          },
        }),
      );
      // Lần hỏng ở cổng khác không còn được tính khi khách quay lại link này
      expect(manager.save).toHaveBeenCalledWith(
        Payment,
        expect.objectContaining({
          payUrl: 'https://old',
          status: 'PENDING_PAYMENT',
        }),
      );
    });

    it('không mở cổng mới khi cổng trước báo đã trả tiền', async () => {
      bookingRepo.findOne
        .mockResolvedValueOnce(pendingBooking)
        .mockResolvedValueOnce({
          ...pendingBooking,
          status: EBookingStatus.PAID,
        });
      await expect(pay(EPaymentMethod.PAYPAL)).resolves.toMatchObject({
        data: { paymentRequired: false },
      });
      expect(paypal.buildPaymentUrl).not.toHaveBeenCalled();
    });

    it('bỏ link vừa tạo nếu đơn đổi tiền trong lúc chờ cổng', async () => {
      bookingRepo.findOne.mockResolvedValue(pendingBooking);
      manager.findOne.mockResolvedValue({
        ...pendingBooking,
        totalAmount: 250000,
      });
      await expect(pay(EPaymentMethod.VNPAY)).rejects.toMatchObject({
        status: HttpStatus.CONFLICT,
      });
      expect(manager.save).not.toHaveBeenCalled();
    });

    it('chặn hai yêu cầu thanh toán cùng lúc', async () => {
      bookingRepo.findOne.mockResolvedValue(pendingBooking);
      redis.acquireLock.mockResolvedValue(false);
      await expect(pay(EPaymentMethod.MOMO)).rejects.toMatchObject({
        response: { error: { code: 'PAYMENT_IN_PROGRESS' } },
      });
    });
  });

  describe('getPaymentStatus', () => {
    it('từ chối khách hàng khác (IDOR 403) trước khi hỏi cổng', async () => {
      bookingRepo.findOne.mockResolvedValue({ ...pendingBooking, userId: 999 });
      await expect(
        paymentService.getPaymentStatus(customerUser, 4),
      ).rejects.toBeInstanceOf(CustomException);
      expect(reconcile.checkBookingThrottled).not.toHaveBeenCalled();
    });

    it('lần trả hỏng vẫn để đơn ở trạng thái chờ và báo có thể thử lại', async () => {
      bookingRepo.findOne.mockResolvedValue({
        ...pendingBooking,
        payment: { status: EPaymentStatus.FAILED } as Payment,
      });
      await expect(
        paymentService.getPaymentStatus(customerUser, 4),
      ).resolves.toMatchObject({
        data: {
          status: 'PENDING',
          isLastAttemptFailed: true,
          hasPendingRefund: false,
        },
      });
    });
  });
});
