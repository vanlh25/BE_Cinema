import { EntityManager } from 'typeorm';
import { Booking } from '../../booking/entities/booking.entity';
import { EBookingStatus } from '../../booking/enums/booking.enum';
import { Ticket } from '../../ticket/entities/ticket.entity';
import { PaymentTransaction } from '../entities/payment-transaction.entity';
import { Payment } from '../entities/payment.entity';
import { Refund } from '../entities/refund.entity';
import {
  EPaymentMethod,
  EPaymentStatus,
  ERefundReason,
} from '../enums/payment.enum';
import { ConcessionStock } from '../../concession/entities/concession-stock.entity';
import { PointTransaction } from '../../loyalty/entities/point-transaction.entity';
import { User } from '../../users/entities/user.entity';
import { Showtime } from '../../showtime/entities/showtime.entity';
import { RefundService } from './refund.service';

describe('RefundService.closeBooking', () => {
  const rows = new Map<unknown, unknown>();
  const manager = {
    findOne: jest.fn((entity: unknown) =>
      Promise.resolve(rows.get(entity) ?? null),
    ),
    find: jest.fn().mockResolvedValue([]),
    update: jest.fn(),
    insert: jest.fn(),
    save: jest.fn(),
    create: jest.fn((_entity: unknown, data: unknown) => data),
    createQueryBuilder: jest.fn(() => builder),
  };
  const builder = {
    update: jest.fn().mockReturnThis(),
    set: jest.fn().mockReturnThis(),
    where: jest.fn().mockReturnThis(),
    execute: jest.fn(),
  };
  const service = new RefundService(
    ...([{}, {}, {}, {}, {}, {}] as unknown as ConstructorParameters<
      typeof RefundService
    >),
  );
  const booking = {
    id: 1,
    userId: 9,
    status: EBookingStatus.PAID,
    totalAmount: 200000,
    pointsUsed: 0,
  } as Booking;
  const close = (order: Booking) =>
    service.closeBooking(
      manager as unknown as EntityManager,
      order,
      ERefundReason.SHOWTIME_CANCELLED,
    );

  beforeEach(() => {
    jest.clearAllMocks();
    rows.clear();
    rows.set(Payment, {
      id: 7,
      method: EPaymentMethod.CASH,
      transactionCode: 'TXN-CASH',
    });
  });

  it('refunds the whole paid amount and links the gateway payment', async () => {
    rows.set(Payment, {
      id: 7,
      method: EPaymentMethod.MOMO,
      transactionCode: 'TXN-1',
    });
    rows.set(PaymentTransaction, { id: 5, gatewayTransactionCode: 'M1' });
    await close(booking);
    expect(manager.save).toHaveBeenCalledWith(
      Refund,
      expect.objectContaining({
        amount: 200000,
        method: 'MOMO',
        paymentTransactionId: 5,
        paymentCode: 'M1',
      }),
    );
  });

  it('also refunds cash orders that never went through a gateway', async () => {
    await close(booking);
    expect(manager.save).toHaveBeenCalledWith(
      Refund,
      expect.objectContaining({
        amount: 200000,
        method: 'CASH',
        paymentTransactionId: null,
      }),
    );
  });

  it('keeps checked-in tickets as history while still refunding the order', async () => {
    await close(booking);
    expect(manager.update).toHaveBeenCalledWith(
      Ticket,
      { bookingId: 1, status: 'ACTIVE' },
      { status: 'CANCELLED' },
    );
    expect(manager.save).toHaveBeenCalled();
  });

  it('opens no refund for free or unpaid orders', async () => {
    await close({ ...booking, totalAmount: 0 });
    expect(manager.update).toHaveBeenCalledWith(
      Payment,
      { id: 7 },
      { status: EPaymentStatus.REFUNDED },
    );
    await close({ ...booking, status: EBookingStatus.PENDING });
    expect(manager.save).not.toHaveBeenCalled();
  });

  it.each([
    [50000, 26000, -24000],
    [10000, 0, -10000],
  ])(
    'takes back the points given with the order, balance %i becomes %i',
    async (balance, left, amount) => {
      rows.set(User, { id: 9, loyaltyPoints: balance });
      await close({ ...booking, pointsEarned: 24000 });
      expect(manager.update).toHaveBeenCalledWith(
        User,
        { id: 9 },
        { loyaltyPoints: left },
      );
      expect(manager.insert).toHaveBeenCalledWith(
        PointTransaction,
        expect.objectContaining({
          type: 'REVOKED',
          amount,
          balanceAfter: left,
        }),
      );
    },
  );

  it('puts food back in the stock of the right cinema unless it was handed over', async () => {
    rows.set(Showtime, { room: { cinemaId: 5 } });
    const food = [{ productId: 4, quantity: 2 }];
    manager.find.mockResolvedValueOnce([]).mockResolvedValueOnce(food);
    await close(booking);
    expect(builder.update).toHaveBeenCalledWith(ConcessionStock);
    expect(builder.where).toHaveBeenCalledWith(expect.any(String), {
      cinemaId: 5,
      productId: 4,
      quantity: 2,
    });

    builder.update.mockClear();
    manager.find.mockResolvedValueOnce([]).mockResolvedValueOnce(food);
    await close({ ...booking, concessionsDeliveredAt: new Date() });
    expect(builder.update).not.toHaveBeenCalledWith(ConcessionStock);
  });
});
