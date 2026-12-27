import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { DataSource } from 'typeorm';
import { Booking } from '../../booking/entities/booking.entity';
import { EBookingStatus } from '../../booking/enums/booking.enum';
import { EPointChange } from '../../loyalty/enums/loyalty.enum';
import { changePoints } from '../../loyalty/utils/change-points';
import { RedisService } from '../../redis/redis.service';
import { Ticket } from '../../ticket/entities/ticket.entity';
import { ETicketStatus } from '../../ticket/enums/ticket.enum';
import { Payment } from '../entities/payment.entity';
import { EPaymentStatus } from '../enums/payment.enum';
import { restoreBookingResources } from '../utils/restore-booking-resources';
import { CancelledShowtimeService } from './cancelled-showtime.service';
import { PaymentSettlementService } from './payment-settlement.service';

jest.mock('../utils/restore-booking-resources', () => ({
  restoreBookingResources: jest.fn(),
}));

jest.mock('../../loyalty/utils/change-points', () => ({
  changePoints: jest.fn(),
}));

const mockedRestoreBookingResources = jest.mocked(restoreBookingResources);
const mockedChangePoints = jest.mocked(changePoints);

describe('CancelledShowtimeService', () => {
  let service: CancelledShowtimeService;
  let qbMock: Record<string, jest.Mock>;
  let managerMock: { findOne: jest.Mock; update: jest.Mock };
  let redisMock: { releaseSeatsByOwner: jest.Mock };
  let eventEmitterMock: { emit: jest.Mock };
  let settlementMock: { broadcastSeatUpdate: jest.Mock };

  beforeEach(async () => {
    jest.clearAllMocks();

    qbMock = {
      innerJoin: jest.fn().mockReturnThis(),
      select: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      take: jest.fn().mockReturnThis(),
      getMany: jest.fn().mockResolvedValue([]),
    };

    managerMock = {
      findOne: jest.fn(),
      update: jest.fn().mockResolvedValue({ affected: 1 }),
    };

    redisMock = {
      releaseSeatsByOwner: jest.fn().mockResolvedValue(undefined),
    };

    eventEmitterMock = {
      emit: jest.fn(),
    };

    settlementMock = {
      broadcastSeatUpdate: jest.fn().mockResolvedValue(undefined),
    };

    mockedRestoreBookingResources.mockResolvedValue([10, 11]);
    mockedChangePoints.mockResolvedValue(true);

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        CancelledShowtimeService,
        {
          provide: getRepositoryToken(Booking),
          useValue: {
            createQueryBuilder: jest.fn().mockReturnValue(qbMock),
          },
        },
        {
          provide: DataSource,
          useValue: {
            transaction: jest.fn(
              (cb: (manager: typeof managerMock) => unknown) => cb(managerMock),
            ),
          },
        },
        { provide: RedisService, useValue: redisMock },
        { provide: EventEmitter2, useValue: eventEmitterMock },
        { provide: PaymentSettlementService, useValue: settlementMock },
      ],
    }).compile();

    service = module.get(CancelledShowtimeService);
  });

  it('đóng đơn PAID, hủy vé, hoàn tài nguyên, thu hồi điểm thưởng và thông báo web cho thành viên', async () => {
    const booking = {
      id: 50,
      userId: 7,
      staffId: null,
      guestSessionId: null,
      showtimeId: 99,
      bookingCode: 'BK-PAID-50',
      status: EBookingStatus.PAID,
      pointsUsed: 5000,
      pointsEarned: 15000,
    } as unknown as Booking;

    qbMock.getMany.mockResolvedValue([{ id: 50 }]);
    managerMock.findOne.mockResolvedValue(booking);

    await service.handleShowtimeCancelled({
      showtimeId: 99,
      movieTitle: 'Interstellar',
    });

    expect(qbMock.andWhere).toHaveBeenCalledWith(
      'booking.showtimeId = :showtimeId',
      { showtimeId: 99 },
    );
    expect(managerMock.update).toHaveBeenCalledWith(
      Booking,
      { id: 50 },
      { status: EBookingStatus.CANCELLED },
    );
    expect(managerMock.update).toHaveBeenCalledWith(
      Ticket,
      { bookingId: 50, status: ETicketStatus.ACTIVE },
      { status: ETicketStatus.CANCELLED },
    );
    // Đơn đã thanh toán không sửa Payment thành FAILED
    expect(managerMock.update).not.toHaveBeenCalledWith(
      Payment,
      expect.anything(),
      expect.anything(),
    );
    expect(mockedRestoreBookingResources).toHaveBeenCalledWith(
      managerMock,
      booking,
    );
    expect(mockedChangePoints).toHaveBeenCalledWith(managerMock, {
      userId: 7,
      bookingId: 50,
      type: EPointChange.REVOKED,
      amount: -15000,
    });
    expect(redisMock.releaseSeatsByOwner).toHaveBeenCalledWith(99, [10, 11], 7);
    expect(settlementMock.broadcastSeatUpdate).toHaveBeenCalledWith(99);
    expect(eventEmitterMock.emit).toHaveBeenCalledWith(
      'notification.create',
      expect.objectContaining({
        userId: 7,
        subject: 'Suất chiếu bị hủy',
        content: expect.stringContaining('Interstellar'),
      }),
    );
  });

  it('đóng đơn PENDING, đánh dấu Payment FAILED và không thu hồi điểm thưởng', async () => {
    const booking = {
      id: 51,
      userId: 8,
      staffId: null,
      guestSessionId: null,
      showtimeId: 100,
      bookingCode: 'BK-PEND-51',
      status: EBookingStatus.PENDING,
      pointsUsed: 2000,
      pointsEarned: 0,
    } as unknown as Booking;

    qbMock.getMany.mockResolvedValue([{ id: 51 }]);
    managerMock.findOne.mockResolvedValue(booking);

    await service.cancelBookingsForCancelledShowtimes(100);

    expect(managerMock.update).toHaveBeenCalledWith(
      Booking,
      { id: 51 },
      { status: EBookingStatus.CANCELLED },
    );
    expect(managerMock.update).toHaveBeenCalledWith(
      Payment,
      { bookingId: 51, status: EPaymentStatus.PENDING_PAYMENT },
      { status: EPaymentStatus.FAILED },
    );
    expect(mockedRestoreBookingResources).toHaveBeenCalledWith(
      managerMock,
      booking,
    );
    expect(mockedChangePoints).not.toHaveBeenCalled();
    expect(eventEmitterMock.emit).toHaveBeenCalledTimes(1);
  });

  it('đóng đơn khách vãng lai, nhả ghế theo guestSessionId và không gửi thông báo web hay đổi điểm', async () => {
    const booking = {
      id: 52,
      userId: null,
      staffId: null,
      guestSessionId: 'g_guest_1',
      showtimeId: 101,
      bookingCode: 'BK-GUEST-52',
      status: EBookingStatus.PAID,
      pointsUsed: 0,
      pointsEarned: 0,
    } as unknown as Booking;

    qbMock.getMany.mockResolvedValue([{ id: 52 }]);
    managerMock.findOne.mockResolvedValue(booking);

    await service.cancelBookingsForCancelledShowtimes(101);

    expect(managerMock.update).toHaveBeenCalledWith(
      Booking,
      { id: 52 },
      { status: EBookingStatus.CANCELLED },
    );
    expect(mockedRestoreBookingResources).toHaveBeenCalledWith(
      managerMock,
      booking,
    );
    expect(mockedChangePoints).not.toHaveBeenCalled();
    expect(redisMock.releaseSeatsByOwner).toHaveBeenCalledWith(
      101,
      [10, 11],
      'g_guest_1',
    );
    expect(eventEmitterMock.emit).not.toHaveBeenCalled();
  });

  it('bỏ qua an toàn nếu đơn đã được đóng trước đó (idempotent)', async () => {
    qbMock.getMany.mockResolvedValue([{ id: 53 }]);
    managerMock.findOne.mockResolvedValue({
      id: 53,
      status: EBookingStatus.CANCELLED,
    });

    await service.cancelBookingsForCancelledShowtimes(102);

    expect(managerMock.update).not.toHaveBeenCalled();
    expect(mockedRestoreBookingResources).not.toHaveBeenCalled();
    expect(mockedChangePoints).not.toHaveBeenCalled();
    expect(redisMock.releaseSeatsByOwner).not.toHaveBeenCalled();
    expect(eventEmitterMock.emit).not.toHaveBeenCalled();
  });
});
