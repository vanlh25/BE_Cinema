import { EventEmitter2 } from '@nestjs/event-emitter';
import { Test } from '@nestjs/testing';
import { getDataSourceToken, getRepositoryToken } from '@nestjs/typeorm';
import { Booking } from '../../booking/entities/booking.entity';
import { SeatHold } from '../../booking/entities/seat-hold.entity';
import { EBookingStatus } from '../../booking/enums/booking.enum';
import { SeatGateway } from '../../booking/seat.gateway';
import { RedisService } from '../../redis/redis.service';
import { ShiftService } from '../../shift/shift.service';
import { TicketService } from '../../ticket/ticket.service';
import { PointTransaction } from '../../loyalty/entities/point-transaction.entity';
import { User } from '../../users/entities/user.entity';
import { PaymentTransaction } from '../entities/payment-transaction.entity';
import { Payment } from '../entities/payment.entity';
import { Refund } from '../entities/refund.entity';
import {
  EPaymentChannel,
  EPaymentMethod,
  EPaymentStatus,
  ERefundReason,
} from '../enums/payment.enum';
import {
  ESettlement,
  PaymentSettlementService,
} from './payment-settlement.service';
import { TicketEmailService } from './ticket-email.service';

describe('PaymentSettlementService', () => {
  let service: PaymentSettlementService;
  let booking: { status: EBookingStatus; totalAmount: number } & Record<
    string,
    unknown
  >;
  let transactions: Array<
    { id: number; status: EPaymentStatus; amount: number } & Record<
      string,
      unknown
    >
  >;
  let summary: Record<string, unknown> | null;
  const update = jest.fn();
  const generateTickets = jest.fn();
  const emit = jest.fn();
  const save = jest.fn();
  const exists = jest.fn();
  const insert = jest.fn();
  let yearlySpend = 0;
  const sendAfterPaid = jest.fn();
  const lockOpenShift = jest.fn();

  beforeEach(async () => {
    jest.clearAllMocks();
    yearlySpend = 0;
    booking = {
      id: 1,
      bookingCode: 'BK-1',
      userId: 9,
      showtimeId: 3,
      pointsUsed: 0,
      status: EBookingStatus.PENDING,
      totalAmount: 90000,
    };
    transactions = [
      {
        id: 5,
        bookingId: 1,
        gatewayOrderCode: 'BK-1-AAA',
        method: EPaymentMethod.MOMO,
        amount: 90000,
        payUrl: 'https://a',
        status: EPaymentStatus.PENDING_PAYMENT,
      },
    ];
    summary = {
      id: 7,
      payUrl: 'https://a',
      status: EPaymentStatus.PENDING_PAYMENT,
    };
    generateTickets.mockResolvedValue([{ id: 1, seatId: 11, qrCode: 'TKT-1' }]);

    // Bản sao nhỏ của database để kiểm tra trạng thái cuối thay vì kiểm tra từng câu lệnh
    update.mockImplementation(
      (entity: unknown, where: Record<string, unknown>, data: object) => {
        const rows: Array<Record<string, unknown>> =
          entity === Booking
            ? [booking]
            : entity === PaymentTransaction
              ? transactions
              : entity === Payment && summary
                ? [{ bookingId: 1, ...summary }]
                : [];
        const matched = rows.filter((row) =>
          Object.entries(where).every(([key, value]) => row[key] === value),
        );
        matched.forEach((row) => Object.assign(row, data));
        if (entity === Payment && matched.length > 0)
          summary = { ...summary, ...data };
        return Promise.resolve({ affected: matched.length });
      },
    );
    const queryBuilder = {
      update: jest.fn().mockReturnThis(),
      set: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      execute: jest.fn(),
      leftJoin: jest.fn().mockReturnThis(),
      select: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      getRawOne: jest.fn(() => Promise.resolve({ spend: String(yearlySpend) })),
    };
    const manager = {
      update,
      findOne: jest.fn((entity: unknown, options: { where: { id?: number } }) =>
        Promise.resolve(
          entity === Booking
            ? { ...booking }
            : entity === Payment
              ? summary
              : entity === User
                ? { id: 9, loyaltyPoints: 500 }
                : options.where.id
                  ? { ...transactions.find((t) => t.id === options.where.id) }
                  : transactions[transactions.length - 1],
        ),
      ),
      find: jest.fn().mockResolvedValue([]),
      save,
      exists,
      insert,
      findOneOrFail: jest.fn().mockResolvedValue({ room: { cinemaId: 5 } }),
      create: jest.fn((_e: unknown, data: unknown) => data),
      createQueryBuilder: () => queryBuilder,
    };

    const module = await Test.createTestingModule({
      providers: [
        PaymentSettlementService,
        {
          provide: getRepositoryToken(Booking),
          useValue: { findOne: jest.fn().mockResolvedValue(null) },
        },
        {
          provide: getRepositoryToken(SeatHold),
          useValue: { find: jest.fn().mockResolvedValue([]) },
        },
        {
          provide: getDataSourceToken(),
          useValue: {
            transaction: (run: (m: unknown) => unknown) => run(manager),
          },
        },
        {
          provide: TicketService,
          useValue: { generateTicketsWithManager: generateTickets },
        },
        {
          provide: RedisService,
          useValue: {
            releaseSeatsByOwner: jest.fn(),
            getHeldSeatIds: jest.fn().mockResolvedValue([]),
          },
        },
        { provide: SeatGateway, useValue: { emitSeatUpdate: jest.fn() } },
        { provide: EventEmitter2, useValue: { emit } },
        { provide: TicketEmailService, useValue: { sendAfterPaid } },
        { provide: ShiftService, useValue: { lockOpenShift } },
      ],
    }).compile();
    service = module.get(PaymentSettlementService);
  });

  it('issues tickets once when the amount matches, even if the gateway repeats itself', async () => {
    await expect(service.settlePaidTransaction(5, 90000, 'M1')).resolves.toBe(
      ESettlement.CONFIRMED,
    );
    await expect(service.settlePaidTransaction(5, 90000, 'M1')).resolves.toBe(
      ESettlement.ALREADY_SETTLED,
    );

    expect(booking.status).toBe(EBookingStatus.PAID);
    expect(transactions[0]).toMatchObject({
      status: EPaymentStatus.SUCCESS,
      gatewayTransactionCode: 'M1',
    });
    expect(generateTickets).toHaveBeenCalledTimes(1);
  });

  it.each([
    [
      'a second payment for a paid order',
      { status: EBookingStatus.PAID },
      90000,
      ERefundReason.DUPLICATE_PAYMENT,
    ],
    [
      'money arriving after the order expired',
      { status: EBookingStatus.EXPIRED },
      90000,
      ERefundReason.LATE_PAYMENT,
    ],
    [
      'money arriving after the order was cancelled',
      { status: EBookingStatus.CANCELLED },
      90000,
      ERefundReason.LATE_PAYMENT,
    ],
    [
      'a different amount than requested',
      {},
      80000,
      ERefundReason.AMOUNT_MISMATCH,
    ],
    ['an unknown amount', {}, null, ERefundReason.AMOUNT_MISMATCH],
    [
      'an old link after the order total changed',
      { totalAmount: 120000 },
      90000,
      ERefundReason.AMOUNT_MISMATCH,
    ],
  ])(
    'keeps %s for refund and issues no ticket',
    async (_name, change, received, reason) => {
      Object.assign(booking, change);
      const statusBefore = booking.status;

      await expect(
        service.settlePaidTransaction(5, received, 'M2'),
      ).resolves.toBe(ESettlement.REFUND_PENDING);

      expect(transactions[0]).toMatchObject({
        status: EPaymentStatus.REFUND_PENDING,
        refundReason: reason,
        receivedAmount: received,
      });
      // Khoản phải trả lại nằm trong danh sách hoàn tiền của quản lý
      expect(save).toHaveBeenCalledWith(
        Refund,
        expect.objectContaining({
          bookingId: 1,
          paymentTransactionId: 5,
          amount: received ?? 90000,
          reason,
        }),
      );
      expect(booking.status).toBe(statusBefore);
      expect(generateTickets).not.toHaveBeenCalled();
      expect(emit).toHaveBeenCalledWith(
        'notification.create',
        expect.objectContaining({ userId: 9 }),
      );
    },
  );

  it.each([
    ['member', 0, 9000],
    ['silver', 2_000_000, 10800],
    ['gold', 5_000_000, 13500],
  ])(
    'gives %s customers their own point rate and remembers it on the order',
    async (_tier, spend, points) => {
      yearlySpend = spend;
      await service.settlePaidTransaction(5, 90000, 'M1');
      expect(booking.pointsEarned).toBe(points);
      expect(insert).toHaveBeenCalledWith(PointTransaction, {
        userId: 9,
        bookingId: 1,
        type: 'EARNED',
        amount: points,
        balanceAfter: 500 + points,
      });
    },
  );

  it('gives no points for tickets bought before the account existed', async () => {
    booking.guestEmail = 'khach@example.com';
    await service.settlePaidTransaction(5, 90000, 'M1');
    expect(insert).not.toHaveBeenCalled();
  });

  it('shows the refund on a closed order but never touches the summary of a paid one', async () => {
    booking.status = EBookingStatus.EXPIRED;
    await service.settlePaidTransaction(5, 90000, 'M3');
    expect(summary?.status).toBe(EPaymentStatus.REFUND_PENDING);

    booking.status = EBookingStatus.PAID;
    summary = { id: 7, status: EPaymentStatus.SUCCESS };
    transactions[0].status = EPaymentStatus.PENDING_PAYMENT;
    await service.settlePaidTransaction(5, 90000, 'M3');
    expect(summary?.status).toBe(EPaymentStatus.SUCCESS);
  });

  it('keeps the order pending when an attempt fails', async () => {
    await service.markAttemptFailed(5);

    expect(transactions[0].status).toBe(EPaymentStatus.FAILED);
    expect(summary?.status).toBe(EPaymentStatus.FAILED);
    expect(booking.status).toBe(EBookingStatus.PENDING);
  });

  it('ignores the failure of an attempt when the customer moved to another link', async () => {
    summary = {
      id: 7,
      payUrl: 'https://b',
      status: EPaymentStatus.PENDING_PAYMENT,
    };

    await service.markAttemptFailed(5);

    expect(transactions[0].status).toBe(EPaymentStatus.FAILED);
    expect(summary?.status).toBe(EPaymentStatus.PENDING_PAYMENT);
  });

  it('accepts money for an attempt that was reported as failed earlier', async () => {
    await service.markAttemptFailed(5);
    await expect(service.settlePaidTransaction(5, 90000, 'M4')).resolves.toBe(
      ESettlement.CONFIRMED,
    );
  });

  it('expires a pending order once and never a paid one', async () => {
    await expect(service.expireBooking(1)).resolves.toBe(true);
    expect(booking.status).toBe(EBookingStatus.EXPIRED);
    booking.status = EBookingStatus.PAID;
    await expect(service.expireBooking(1)).resolves.toBe(false);
    expect(booking.status).toBe(EBookingStatus.PAID);
  });

  it('refuses cash when the total changed after the staff saw it', async () => {
    booking.totalAmount = 95000;
    await expect(
      service.confirmDirectPayment(
        1,
        EPaymentMethod.CASH,
        'CASH-1',
        EPaymentChannel.COUNTER,
        90000,
      ),
    ).rejects.toMatchObject({
      response: { error: { code: 'BOOKING_CHANGED' } },
    });
    expect(booking.status).toBe(EBookingStatus.PENDING);
  });

  describe('money collected at the counter', () => {
    const collect = (referenceCode: string | null = null) =>
      service.confirmDirectPayment(
        1,
        EPaymentMethod.CARD,
        'CARD-1',
        EPaymentChannel.COUNTER,
        90000,
        {
          staffId: 7,
          referenceCode,
        },
      );

    beforeEach(() => {
      exists.mockResolvedValue(false);
      lockOpenShift.mockResolvedValue(12);
    });

    it('writes the shift and the reference code on the payment', async () => {
      await collect('REF123');
      expect(lockOpenShift).toHaveBeenCalledWith(expect.anything(), 7, 5);
      expect(summary).toMatchObject({
        shiftId: 12,
        referenceCode: 'REF123',
        method: 'CARD',
        status: EPaymentStatus.SUCCESS,
      });
      expect(booking.status).toBe(EBookingStatus.PAID);
    });

    it('takes no money without an open shift', async () => {
      lockOpenShift.mockRejectedValue(new Error('SHIFT_REQUIRED'));
      await expect(collect()).rejects.toThrow('SHIFT_REQUIRED');
      expect(booking.status).toBe(EBookingStatus.PENDING);
    });

    it('refuses a reference code that already paid for another order', async () => {
      exists.mockResolvedValue(true);
      await expect(collect('REF123')).rejects.toMatchObject({
        response: { error: { code: 'REFERENCE_CODE_USED' } },
      });
      expect(booking.status).toBe(EBookingStatus.PENDING);
    });
  });
});
