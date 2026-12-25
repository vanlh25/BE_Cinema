import { User } from '../users/entities/user.entity';
import { Showtime } from '../showtime/entities/showtime.entity';
import { HttpStatus } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Test, TestingModule } from '@nestjs/testing';
import { getDataSourceToken, getRepositoryToken } from '@nestjs/typeorm';
import { EntityManager } from 'typeorm';
import { IAuthenticatedUser } from '../../core/security/jwt/jwt-payload.interface';
import { Booking } from '../booking/entities/booking.entity';
import { EBookingStatus } from '../booking/enums/booking.enum';
import { EShowtimeStatus } from '../showtime/enums/EShowTimeStatus.enum';
import { EUserRole, EUserStatus } from '../users/enums/user.enum';
import { EAudienceType } from '../pricing/enums/pricing.enum';
import { TicketPrice } from './entities/ticket-price.entity';
import { Ticket } from './entities/ticket.entity';
import { ETicketStatus } from './enums/ticket.enum';
import { TicketService } from './ticket.service';

describe('TicketService (Online Check-in & IDOR)', () => {
  let service: TicketService;
  let ticketRepoMock: {
    findOne: jest.Mock;
    find: jest.Mock;
    count: jest.Mock;
    createQueryBuilder: jest.Mock;
  };
  let ticketPriceRepoMock: {
    findOne: jest.Mock;
    find: jest.Mock;
    create: jest.Mock;
    save: jest.Mock;
    remove: jest.Mock;
  };
  let bookingRepoMock: { findOne: jest.Mock };
  let eventEmitterMock: { emit: jest.Mock };
  let txManagerMock: {
    findOne: jest.Mock;
    find: jest.Mock;
    create: jest.Mock;
    save: jest.Mock;
  };

  const customerUser: IAuthenticatedUser = {
    id: 10,
    email: 'user10@example.com',
    fullName: 'Khách 10',
    role: EUserRole.CUSTOMER,
    status: EUserStatus.ACTIVE,
    loyaltyPoints: 0,
  };

  const otherCustomer: IAuthenticatedUser = {
    id: 20,
    email: 'user20@example.com',
    fullName: 'Khách 20',
    role: EUserRole.CUSTOMER,
    status: EUserStatus.ACTIVE,
    loyaltyPoints: 0,
  };

  beforeEach(async () => {
    ticketRepoMock = {
      findOne: jest.fn(),
      find: jest.fn(),
      count: jest.fn(),
      createQueryBuilder: jest.fn(),
    };
    ticketPriceRepoMock = {
      findOne: jest.fn(),
      find: jest.fn(),
      create: jest.fn((d: unknown) => d),
      save: jest.fn((d: unknown) => Promise.resolve(d)),
      remove: jest.fn(),
    };
    bookingRepoMock = { findOne: jest.fn() };
    eventEmitterMock = { emit: jest.fn() };

    txManagerMock = {
      findOne: jest.fn(),
      find: jest.fn(),
      create: jest.fn((_e: unknown, d: unknown) => d),
      save: jest.fn((_e: unknown, d: unknown) => Promise.resolve(d)),
    };

    const dataSourceMock = {
      transaction: jest.fn(async (cb: (m: EntityManager) => Promise<unknown>) =>
        cb(txManagerMock as unknown as EntityManager),
      ),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        TicketService,
        {
          provide: getRepositoryToken(TicketPrice),
          useValue: ticketPriceRepoMock,
        },
        { provide: getRepositoryToken(Ticket), useValue: ticketRepoMock },
        { provide: getRepositoryToken(Booking), useValue: bookingRepoMock },
        { provide: getDataSourceToken(), useValue: dataSourceMock },
        { provide: EventEmitter2, useValue: eventEmitterMock },
      ],
    }).compile();

    service = module.get<TicketService>(TicketService);
  });

  describe('locked ticket price', () => {
    const issue = (hold: object) => {
      txManagerMock.find
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([
          { seatId: 1, seat: { room: { roomType: 'standard' } }, ...hold },
        ])
        .mockResolvedValueOnce([
          { id: 9, roomType: 'standard', price: 120000 },
        ]);
      txManagerMock.findOne.mockResolvedValue({ publicStartTime: new Date() });
      return service.generateTicketsWithManager(
        txManagerMock as unknown as EntityManager,
        { id: 1, showtimeId: 2 } as Booking,
      );
    };

    it('uses the price stored on the seat, not the current price table', async () => {
      await expect(
        issue({ price: 80000, ticketPriceId: 6 }),
      ).resolves.toMatchObject([{ price: 80000, ticketPriceId: 6 }]);
    });

    it('falls back to the price table for orders made before prices were stored', async () => {
      await expect(
        issue({ price: null, ticketPriceId: null }),
      ).resolves.toMatchObject([{ price: 120000, ticketPriceId: 9 }]);
    });

    it('refuses to delete a price that a pending order still needs', async () => {
      ticketPriceRepoMock.findOne.mockResolvedValue({ id: 6 });
      const count = jest.fn().mockResolvedValueOnce(0).mockResolvedValueOnce(1);
      const remove = jest.fn();
      Object.assign(txManagerMock, { count, delete: remove });
      await expect(service.deleteTicketPrice(6)).rejects.toMatchObject({
        status: HttpStatus.CONFLICT,
      });
      expect(remove).not.toHaveBeenCalled();
    });
  });

  describe('checkInByQrCode', () => {
    it('chặn khi nhân viên quét nhầm mã đơn BK- thay vì mã vé TKT-', async () => {
      await expect(
        service.checkInByQrCode('BK-12345', 99),
      ).rejects.toMatchObject({ status: HttpStatus.BAD_REQUEST });
    });

    it('chặn quét trùng (409) khi vé đã được check-in trước đó', async () => {
      txManagerMock.findOne.mockResolvedValueOnce({
        id: 1,
        qrCode: 'TKT-AAA',
        isCheckedIn: true,
        checkedInAt: new Date(),
        status: ETicketStatus.USED,
      });

      await expect(
        service.checkInByQrCode('TKT-AAA', 99),
      ).rejects.toMatchObject({ status: HttpStatus.CONFLICT });
    });

    it('chặn soát vé nếu mở quá sớm hơn 60 phút trước giờ chiếu', async () => {
      const threeHoursLater = new Date(Date.now() + 3 * 60 * 60 * 1000);
      txManagerMock.findOne
        .mockResolvedValueOnce({
          id: 2,
          bookingId: 10,
          showtimeId: 5,
          qrCode: 'TKT-EARLY',
          isCheckedIn: false,
          status: ETicketStatus.ACTIVE,
        })
        .mockResolvedValueOnce({ id: 10, status: EBookingStatus.PAID })
        .mockResolvedValueOnce({
          id: 5,
          status: EShowtimeStatus.SCHEDULED,
          publicStartTime: threeHoursLater,
          movieEndTime: new Date(threeHoursLater.getTime() + 2 * 3600 * 1000),
          room: { cinemaId: 1, name: 'Phòng 1', cinema: { name: 'Rạp A' } },
        });

      await expect(
        service.checkInByQrCode('TKT-EARLY', 99),
      ).rejects.toMatchObject({ status: HttpStatus.BAD_REQUEST });
    });

    it('chặn soát vé khi nhân viên quét nhầm vé của rạp khác', async () => {
      const inTwentyMinutes = new Date(Date.now() + 20 * 60 * 1000);
      txManagerMock.findOne
        .mockResolvedValueOnce({
          id: 3,
          bookingId: 11,
          showtimeId: 6,
          qrCode: 'TKT-CINEMA',
          isCheckedIn: false,
          status: ETicketStatus.ACTIVE,
        })
        .mockResolvedValueOnce({ id: 11, status: EBookingStatus.PAID })
        .mockResolvedValueOnce({
          id: 6,
          status: EShowtimeStatus.SCHEDULED,
          publicStartTime: inTwentyMinutes,
          movieEndTime: new Date(inTwentyMinutes.getTime() + 2 * 3600 * 1000),
          room: { cinemaId: 2, name: 'Phòng 2', cinema: { name: 'Rạp B' } },
        });

      await expect(
        service.checkInByQrCode('TKT-CINEMA', 99, { cinemaId: 1 }),
      ).rejects.toMatchObject({ status: HttpStatus.BAD_REQUEST });
    });

    it('soát vé thành công trong khung giờ hợp lệ: chuyển USED, lưu checkedInByStaffId và gửi thông báo', async () => {
      const inFifteenMinutes = new Date(Date.now() + 15 * 60 * 1000);
      const lockedTicket = {
        id: 4,
        bookingId: 12,
        showtimeId: 7,
        qrCode: 'TKT-VALID01',
        isCheckedIn: false,
        checkedInAt: null as Date | null,
        checkedInByStaffId: null as number | null,
        audienceType: EAudienceType.ADULT,
        status: ETicketStatus.ACTIVE,
      };

      txManagerMock.findOne
        .mockResolvedValueOnce(lockedTicket)
        .mockResolvedValueOnce({
          id: 12,
          userId: 10,
          status: EBookingStatus.PAID,
        })
        .mockResolvedValueOnce({
          id: 7,
          status: EShowtimeStatus.SCHEDULED,
          publicStartTime: inFifteenMinutes,
          movieEndTime: new Date(inFifteenMinutes.getTime() + 2 * 3600 * 1000),
          room: { cinemaId: 1, name: 'Phòng 1', cinema: { name: 'Rạp A' } },
          movie: { title: 'Dune 2' },
        });

      ticketRepoMock.findOne.mockResolvedValue({
        ...lockedTicket,
        isCheckedIn: true,
        status: ETicketStatus.USED,
        checkedInByStaffId: 99,
        booking: { id: 12, userId: 10 },
        showtime: { movie: { title: 'Dune 2' }, room: { name: 'Phòng 1' } },
      });

      const res = await service.checkInByQrCode('TKT-VALID01', 99, {
        cinemaId: 1,
      });

      expect(res.success).toBe(true);
      expect(lockedTicket.isCheckedIn).toBe(true);
      expect(lockedTicket.status).toBe(ETicketStatus.USED);
      expect(lockedTicket.checkedInByStaffId).toBe(99);
      expect(eventEmitterMock.emit).toHaveBeenCalledWith(
        'notification.create',
        expect.objectContaining({ userId: 10 }),
      );
    });
  });

  describe('student and child tickets', () => {
    const start = new Date(Date.now() + 10 * 60 * 1000);
    const useTicket = (): Record<string, unknown> => {
      const ticket = {
        id: 1,
        bookingId: 12,
        showtimeId: 7,
        status: ETicketStatus.ACTIVE,
        audienceType: EAudienceType.STUDENT,
      };
      const rows = new Map<unknown, unknown>([
        [Ticket, ticket],
        [Booking, { id: 12, status: EBookingStatus.PAID }],
        [
          Showtime,
          {
            id: 7,
            status: EShowtimeStatus.SCHEDULED,
            publicStartTime: start,
            movieEndTime: new Date(start.getTime() + 7_200_000),
            room: { cinemaId: 1 },
          },
        ],
      ]);
      txManagerMock.findOne.mockImplementation((entity: unknown) =>
        Promise.resolve(rows.get(entity) ?? null),
      );
      return ticket;
    };

    it('asks staff to check the card first and keeps the ticket unused', async () => {
      const ticket = useTicket();
      await expect(
        service.checkInByQrCode('TKT-S', 99, {}),
      ).rejects.toMatchObject({
        response: { error: { code: 'ID_CHECK_REQUIRED' } },
      });
      expect(ticket.status).toBe(ETicketStatus.ACTIVE);
    });

    it('lets the customer in once staff confirm the card', async () => {
      const ticket = useTicket();
      ticketRepoMock.findOne.mockResolvedValue({ ...ticket, booking: {} });
      await expect(
        service.checkInByQrCode('TKT-S', 99, { isIdChecked: true }),
      ).resolves.toMatchObject({ success: true });
      expect(ticket.status).toBe(ETicketStatus.USED);
    });
  });

  describe('staff cinema assignment', () => {
    it('refuses a ticket from a cinema the staff member is not assigned to', async () => {
      const start = new Date(Date.now() + 10 * 60 * 1000);
      const rows = new Map<unknown, unknown>([
        [
          Ticket,
          { id: 1, bookingId: 12, showtimeId: 7, status: ETicketStatus.ACTIVE },
        ],
        [Booking, { id: 12, status: EBookingStatus.PAID }],
        [
          Showtime,
          {
            id: 7,
            status: EShowtimeStatus.SCHEDULED,
            publicStartTime: start,
            roomReleaseTime: new Date(start.getTime() + 3 * 3600 * 1000),
            room: { cinemaId: 2 },
          },
        ],
        [User, { id: 99, role: EUserRole.STAFF, cinemaId: 1 }],
      ]);
      txManagerMock.findOne.mockImplementation((entity: unknown) =>
        Promise.resolve(rows.get(entity)),
      );

      await expect(
        service.checkInByQrCode('TKT-OTHER', 99, {}),
      ).rejects.toMatchObject({
        response: { error: { code: 'TICKET_WRONG_CINEMA' } },
      });
      expect(txManagerMock.save).not.toHaveBeenCalled();
    });
  });

  describe('Chống IDOR & Idempotent Ticket Generation', () => {
    it('chặn khách hàng khác xem danh sách vé của đơn không thuộc sở hữu (403)', async () => {
      bookingRepoMock.findOne.mockResolvedValue({
        id: 50,
        userId: customerUser.id,
        staffId: null,
      });

      await expect(
        service.getTicketsByBooking(50, otherCustomer),
      ).rejects.toMatchObject({ status: HttpStatus.FORBIDDEN });
    });

    it('generateTicketsWithManager trả lại vé hiện có (idempotent) nếu đơn đã từng xuất vé', async () => {
      const existing = [{ id: 1, qrCode: 'TKT-EXISTING' }] as Ticket[];
      txManagerMock.find.mockResolvedValueOnce(existing);

      const result = await service.generateTicketsWithManager(
        txManagerMock as unknown as EntityManager,
        { id: 50, showtimeId: 7 } as Booking,
      );

      expect(result).toBe(existing);
      expect(txManagerMock.save).not.toHaveBeenCalled();
    });
  });

  describe('soát cả đơn một lần', () => {
    const update = jest.fn();
    let tickets: Array<{
      id: number;
      status: ETicketStatus;
      isCheckedIn: boolean;
      audienceType: EAudienceType;
    }>;
    const ticket = (id: number, change: object = {}) => ({
      id,
      status: ETicketStatus.ACTIVE,
      isCheckedIn: false,
      audienceType: EAudienceType.ADULT,
      ...change,
    });
    const setup = (booking: object = {}, operator: object = {}) => {
      txManagerMock.findOne.mockImplementation((entity: unknown) =>
        Promise.resolve(
          entity === Booking
            ? {
                id: 1,
                bookingCode: 'BK-1',
                showtimeId: 3,
                status: EBookingStatus.PAID,
                ...booking,
              }
            : entity === User
              ? { id: 7, role: EUserRole.STAFF, cinemaId: 5, ...operator }
              : {
                  status: EShowtimeStatus.SCHEDULED,
                  publicStartTime: new Date(Date.now() + 10 * 60 * 1000),
                  movieEndTime: new Date(Date.now() + 120 * 60 * 1000),
                  room: { cinemaId: 5 },
                },
        ),
      );
      txManagerMock.find.mockImplementation(() => Promise.resolve(tickets));
      Object.assign(txManagerMock, { update });
      ticketRepoMock.find.mockResolvedValue([]);
    };
    const checkedIds = () =>
      (update.mock.calls[0] as [unknown, { id: { value: number[] } }])[1].id
        .value;

    beforeEach(() => {
      update.mockReset();
      tickets = [
        ticket(1),
        ticket(2),
        ticket(3, { status: ETicketStatus.USED, isCheckedIn: true }),
      ];
      setup();
    });

    it('chỉ đánh dấu các vé còn lại', async () => {
      await service.checkInOrder('BK-1', 7, {});
      expect(checkedIds()).toEqual([1, 2]);
    });

    it('soát được riêng vé của người đã tới', async () => {
      await service.checkInOrder('BK-1', 7, { ticketIds: [2] });
      expect(checkedIds()).toEqual([2]);
    });

    it('có vé giảm giá thì phải xác nhận đã xem giấy tờ', async () => {
      tickets[1].audienceType = EAudienceType.STUDENT;
      await expect(service.checkInOrder('BK-1', 7, {})).rejects.toMatchObject({
        response: { error: { code: 'ID_CHECK_REQUIRED' } },
      });
      expect(update).not.toHaveBeenCalled();
      await service.checkInOrder('BK-1', 7, { isIdChecked: true });
      expect(checkedIds()).toEqual([1, 2]);
    });

    it.each([
      ['TICKET_ALREADY_CHECKED_IN', {}, {}, { ticketIds: [3] }],
      ['TICKET_NOT_IN_ORDER', {}, {}, { ticketIds: [1, 99] }],
      ['BOOKING_NOT_PAID', { status: EBookingStatus.CANCELLED }, {}, {}],
      ['TICKET_WRONG_CINEMA', {}, { cinemaId: 6 }, {}],
    ])(
      'từ chối %s và không đánh dấu vé nào',
      async (code, booking, operator, dto) => {
        setup(booking, operator);
        await expect(
          service.checkInOrder('BK-1', 7, dto),
        ).rejects.toMatchObject({ response: { error: { code } } });
        expect(update).not.toHaveBeenCalled();
      },
    );
  });
});
