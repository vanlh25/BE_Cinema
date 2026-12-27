import { EBookingStatus } from '../../booking/enums/booking.enum';
import {
  EGatewayState,
  EPaymentMethod,
  EPaymentStatus,
} from '../enums/payment.enum';
import { unpaidResult } from '../interfaces/gateway-result.interface';
import { PaymentTransaction } from '../entities/payment-transaction.entity';
import { PaymentReconcileService } from './payment-reconcile.service';

const paid = {
  state: EGatewayState.PAID,
  amount: 90000,
  transactionCode: 'G1',
};

describe('PaymentReconcileService', () => {
  const transactionRepo = { update: jest.fn(), find: jest.fn() };
  const bookingRepo = { findOne: jest.fn(), find: jest.fn() };
  const seatHoldRepo = { find: jest.fn(), update: jest.fn() };
  const settlement = {
    settlePaidTransaction: jest.fn(),
    markAttemptFailed: jest.fn(),
    expireBooking: jest.fn(),
    broadcastSeatUpdate: jest.fn(),
  };
  const momo = { queryPayment: jest.fn() };
  const vnpay = { queryPayment: jest.fn() };
  const paypal = { queryPayment: jest.fn(), captureOrder: jest.fn() };
  const stripe = { queryPayment: jest.fn(), closeSession: jest.fn() };
  const redis = { acquireLock: jest.fn(), releaseLock: jest.fn() };
  let service: PaymentReconcileService;

  const attempt = (method: EPaymentMethod) =>
    ({
      id: 5,
      bookingId: 1,
      method,
      amount: 90000,
      gatewayOrderCode: 'BK-1-AAA',
      gatewayOrderId: 'PP-1',
      gatewayCreatedAt: new Date(0),
      status: EPaymentStatus.PENDING_PAYMENT,
    }) as PaymentTransaction;

  beforeEach(() => {
    jest.resetAllMocks();
    redis.acquireLock.mockResolvedValue(true);
    seatHoldRepo.find.mockResolvedValue([]);
    const deps = [
      transactionRepo,
      bookingRepo,
      seatHoldRepo,
      settlement,
      momo,
      vnpay,
      paypal,
      stripe,
      redis,
    ];
    service = new PaymentReconcileService(
      ...(deps as unknown as ConstructorParameters<
        typeof PaymentReconcileService
      >),
    );
  });

  it('settles a paid MoMo link without any callback', async () => {
    momo.queryPayment.mockResolvedValue(paid);
    await service.checkTransaction(attempt(EPaymentMethod.MOMO));
    expect(settlement.settlePaidTransaction).toHaveBeenCalledWith(
      5,
      90000,
      'G1',
    );
  });

  it.each([EGatewayState.PENDING, EGatewayState.UNKNOWN] as const)(
    'changes nothing while the gateway says %s',
    async (state) => {
      vnpay.queryPayment.mockResolvedValue(unpaidResult(state));
      await service.checkTransaction(attempt(EPaymentMethod.VNPAY));
      expect(settlement.settlePaidTransaction).not.toHaveBeenCalled();
      expect(settlement.markAttemptFailed).not.toHaveBeenCalled();
    },
  );

  it('captures an approved PayPal order only while the order can still be paid', async () => {
    paypal.queryPayment.mockResolvedValue(unpaidResult(EGatewayState.APPROVED));
    paypal.captureOrder.mockResolvedValue(paid);
    bookingRepo.findOne.mockResolvedValueOnce({
      status: EBookingStatus.PENDING,
      totalAmount: 90000,
    });
    await service.checkTransaction(attempt(EPaymentMethod.PAYPAL));
    expect(paypal.captureOrder).toHaveBeenCalledWith('PP-1', 'BK-1-AAA', 90000);

    paypal.captureOrder.mockClear();
    for (const booking of [
      { status: EBookingStatus.PAID, totalAmount: 90000 },
      { status: EBookingStatus.EXPIRED, totalAmount: 90000 },
      { status: EBookingStatus.PENDING, totalAmount: 120000 },
    ]) {
      bookingRepo.findOne.mockResolvedValueOnce(booking);
      await service.checkTransaction(attempt(EPaymentMethod.PAYPAL));
    }
    expect(paypal.captureOrder).not.toHaveBeenCalled();
    expect(settlement.markAttemptFailed).toHaveBeenCalledTimes(3);
  });

  it('closes a Stripe page once the order can no longer be paid', async () => {
    stripe.queryPayment.mockResolvedValue(unpaidResult(EGatewayState.PENDING));
    stripe.closeSession.mockResolvedValue(unpaidResult(EGatewayState.FAILED));
    const open = {
      status: EBookingStatus.PENDING,
      totalAmount: 90000,
      expiredAt: new Date(Date.now() + 60_000),
    };
    bookingRepo.findOne.mockResolvedValueOnce(open);
    await service.checkTransaction(attempt(EPaymentMethod.STRIPE));
    expect(stripe.closeSession).not.toHaveBeenCalled();
    expect(settlement.markAttemptFailed).not.toHaveBeenCalled();

    for (const change of [
      { status: EBookingStatus.EXPIRED },
      { totalAmount: 120000 },
      { expiredAt: new Date(Date.now() - 1000) },
    ]) {
      bookingRepo.findOne.mockResolvedValueOnce({ ...open, ...change });
      await service.checkTransaction(attempt(EPaymentMethod.STRIPE));
    }
    expect(stripe.closeSession).toHaveBeenCalledTimes(3);
    expect(stripe.closeSession).toHaveBeenCalledWith('PP-1', 'BK-1-AAA');
    expect(settlement.markAttemptFailed).toHaveBeenCalledTimes(3);
  });

  it('keeps the money when the customer paid just before the Stripe page was closed', async () => {
    stripe.queryPayment.mockResolvedValue(unpaidResult(EGatewayState.PENDING));
    stripe.closeSession.mockResolvedValue(paid);
    bookingRepo.findOne.mockResolvedValueOnce({
      status: EBookingStatus.EXPIRED,
      totalAmount: 90000,
    });
    await service.checkTransaction(attempt(EPaymentMethod.STRIPE));
    expect(settlement.settlePaidTransaction).toHaveBeenCalledWith(
      5,
      90000,
      'G1',
    );
  });

  describe('expireOverdueBookings', () => {
    const overdueBy = (ms: number) =>
      bookingRepo.find.mockResolvedValue([
        { id: 1, expiredAt: new Date(Date.now() - ms) },
      ]);

    it('asks the gateway before closing the order', async () => {
      overdueBy(1000);
      transactionRepo.find.mockResolvedValue([attempt(EPaymentMethod.MOMO)]);
      momo.queryPayment.mockResolvedValue(paid);
      await service.expireOverdueBookings();
      expect(
        settlement.settlePaidTransaction.mock.invocationCallOrder[0],
      ).toBeLessThan(settlement.expireBooking.mock.invocationCallOrder[0]);
    });

    it('waits two more minutes when the gateway does not answer, then closes', async () => {
      transactionRepo.find.mockResolvedValue([attempt(EPaymentMethod.MOMO)]);
      momo.queryPayment.mockResolvedValue(unpaidResult(EGatewayState.UNKNOWN));
      overdueBy(30_000);
      await service.expireOverdueBookings();
      expect(settlement.expireBooking).not.toHaveBeenCalled();
      overdueBy(150_000);
      await service.expireOverdueBookings();
      expect(settlement.expireBooking).toHaveBeenCalledWith(1);
    });

    it('does nothing when another server holds the lock', async () => {
      redis.acquireLock.mockResolvedValue(false);
      await service.expireOverdueBookings();
      expect(bookingRepo.find).not.toHaveBeenCalled();
    });
  });
});
