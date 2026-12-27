import { HttpStatus } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Test, TestingModule } from '@nestjs/testing';
import { getDataSourceToken, getRepositoryToken } from '@nestjs/typeorm';
import { In } from 'typeorm';
import { CustomException } from '../../core/exceptions/custom.exception';
import { IAuthenticatedUser } from '../../core/security/jwt/jwt-payload.interface';
import { Seat } from '../cinema/entities/seat.entity';
import { ERoomType, ESeatStatus } from '../cinema/enums/cinema.enum';
import { ConcessionProduct } from '../concession/entities/concession-product.entity';
import { ConcessionStock } from '../concession/entities/concession-stock.entity';
import { Promotion } from '../promotion/entities/promotion.entity';
import { RedisService } from '../redis/redis.service';
import { Showtime } from '../showtime/entities/showtime.entity';
import { EShowtimeStatus } from '../showtime/enums/EShowTimeStatus.enum';
import { EAudienceType } from '../pricing/enums/pricing.enum';
import { PricingService } from '../pricing/pricing.service';
import { EDayType } from '../ticket/enums/ticket.enum';
import { Ticket } from '../ticket/entities/ticket.entity';
import { PointTransaction } from '../loyalty/entities/point-transaction.entity';
import { User } from '../users/entities/user.entity';
import { EUserRole, EUserStatus } from '../users/enums/user.enum';
import { BookingService } from './booking.service';
import { BookingConcession } from './entities/booking-concession.entity';
import { Booking } from './entities/booking.entity';
import { SeatHold } from './entities/seat-hold.entity';
import { EBookingStatus, ESeatHoldStatus } from './enums/booking.enum';
import { SeatGateway } from './seat.gateway';

describe('BookingService', () => {
  let service: BookingService;

  const createRepoMock = () => ({
    find: jest.fn(),
    findOne: jest.fn(),
    findAndCount: jest.fn(),
    delete: jest.fn(),
    update: jest.fn(),
    exists: jest.fn(),
    count: jest.fn().mockResolvedValue(0),
    create: jest.fn((x: unknown) => x),
    save: jest.fn((x: unknown) => Promise.resolve(x)),
  });

  let bookingRepo: ReturnType<typeof createRepoMock>;
  let bookingConcessionRepo: ReturnType<typeof createRepoMock>;
  let seatHoldRepo: ReturnType<typeof createRepoMock>;
  let seatRepo: ReturnType<typeof createRepoMock>;
  let ticketRepo: ReturnType<typeof createRepoMock>;
  let showtimeRepo: ReturnType<typeof createRepoMock>;
  let concessionRepo: ReturnType<typeof createRepoMock>;
  let concessionStockRepo: ReturnType<typeof createRepoMock>;
  let promotionRepo: ReturnType<typeof createRepoMock>;
  let userRepo: ReturnType<typeof createRepoMock>;
  // Giá cố định, phụ thu bằng 0 trừ phần từng bài test cần
  const loadRules = jest.fn();
  const priceRules = (settings: object = {}) => ({
    prices: [EDayType.WEEKDAY, EDayType.WEEKEND].map((dayType) => ({
      id: 6,
      roomType: ERoomType.STANDARD,
      dayType,
      price: 80000,
    })),
    settings: {
      vipSeatSurcharge: 0,
      coupleSeatSurcharge: 0,
      format3dSurcharge: 0,
      holidaySurcharge: 0,
      studentDiscount: 0,
      childDiscount: 0,
      ...settings,
    },
    timeSlots: [],
    holidays: new Set<string>(),
  });
  let redisServiceMock: {
    holdSeatsAtomic: jest.Mock;
    getSeatHolders: jest.Mock;
    releaseSeatsByOwner: jest.Mock;
    extendSeatHoldTTL: jest.Mock;
    getHeldSeatIds: jest.Mock;
    acquireLock: jest.Mock;
    releaseLock: jest.Mock;
    transferSeats: jest.Mock;
  };
  let seatGatewayMock: { emitSeatUpdate: jest.Mock };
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
      count: jest.Mock;
      query: jest.Mock;
      create: jest.Mock;
      save: jest.Mock;
      update: jest.Mock;
      insert: jest.Mock;
      delete: jest.Mock;
      createQueryBuilder: jest.Mock;
    };
  };
  let dataSourceMock: {
    manager: unknown;
    createQueryRunner: jest.Mock;
    transaction: jest.Mock;
  };

  const customerUser: IAuthenticatedUser = {
    id: 10,
    email: 'customer@example.com',
    fullName: 'Khách A',
    role: EUserRole.CUSTOMER,
    status: EUserStatus.ACTIVE,
    loyaltyPoints: 10000,
  };

  const otherCustomer: IAuthenticatedUser = {
    id: 20,
    email: 'other@example.com',
    fullName: 'Khách B',
    role: EUserRole.CUSTOMER,
    status: EUserStatus.ACTIVE,
    loyaltyPoints: 0,
  };

  beforeEach(async () => {
    bookingRepo = createRepoMock();
    bookingConcessionRepo = createRepoMock();
    seatHoldRepo = createRepoMock();
    seatRepo = createRepoMock();
    ticketRepo = createRepoMock();
    showtimeRepo = createRepoMock();
    concessionRepo = createRepoMock();
    concessionStockRepo = createRepoMock();
    promotionRepo = createRepoMock();
    userRepo = createRepoMock();

    redisServiceMock = {
      holdSeatsAtomic: jest.fn(),
      getSeatHolders: jest.fn(),
      releaseSeatsByOwner: jest.fn().mockResolvedValue(1),
      extendSeatHoldTTL: jest.fn().mockResolvedValue(1),
      getHeldSeatIds: jest.fn().mockResolvedValue([]),
      acquireLock: jest.fn().mockResolvedValue(true),
      releaseLock: jest.fn().mockResolvedValue(undefined),
      transferSeats: jest.fn(),
    };

    loadRules.mockResolvedValue(priceRules());
    seatGatewayMock = { emitSeatUpdate: jest.fn() };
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
        count: jest.fn().mockResolvedValue(0),
        query: jest.fn(),
        create: jest.fn((_entity: unknown, data: unknown) => data),
        save: jest.fn((_entity: unknown, data: unknown) =>
          Promise.resolve({ id: 500, ...(data as object) }),
        ),
        update: jest.fn().mockResolvedValue({ affected: 1 }),
        insert: jest.fn().mockResolvedValue(undefined),
        delete: jest.fn().mockResolvedValue({ affected: 1 }),
        createQueryBuilder: jest.fn().mockReturnValue(qbMock),
      },
    };

    dataSourceMock = {
      manager: queryRunnerMock.manager,
      createQueryRunner: jest.fn().mockReturnValue(queryRunnerMock),
      transaction: jest.fn(async (cb: (manager: unknown) => Promise<void>) =>
        cb(queryRunnerMock.manager),
      ),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        BookingService,
        { provide: getRepositoryToken(Booking), useValue: bookingRepo },
        {
          provide: getRepositoryToken(BookingConcession),
          useValue: bookingConcessionRepo,
        },
        { provide: getRepositoryToken(SeatHold), useValue: seatHoldRepo },
        { provide: getRepositoryToken(Seat), useValue: seatRepo },
        { provide: getRepositoryToken(Ticket), useValue: ticketRepo },
        { provide: PricingService, useValue: { loadRules } },
        { provide: getRepositoryToken(Showtime), useValue: showtimeRepo },
        {
          provide: getRepositoryToken(ConcessionProduct),
          useValue: concessionRepo,
        },
        {
          provide: getRepositoryToken(ConcessionStock),
          useValue: concessionStockRepo,
        },
        { provide: getRepositoryToken(Promotion), useValue: promotionRepo },
        { provide: getRepositoryToken(User), useValue: userRepo },
        { provide: getDataSourceToken(), useValue: dataSourceMock },
        { provide: RedisService, useValue: redisServiceMock },
        { provide: SeatGateway, useValue: seatGatewayMock },
        { provide: EventEmitter2, useValue: eventEmitterMock },
      ],
    }).compile();

    service = module.get<BookingService>(BookingService);
  });

  describe('loyalty discount cap', () => {
    it('limits combo redemption to 20% of the order', () => {
      const resolve = (
        service as unknown as {
          resolvePointsDiscount: (
            subtotal: number,
            payable: number,
            points: number,
          ) => unknown;
        }
      ).resolvePointsDiscount.bind(service);

      expect(resolve(200000, 200000, 109000)).toEqual({
        pointsUsed: 40000,
        pointsDiscountAmount: 40000,
      });
    });

    it('only takes the points needed for what the voucher left unpaid', () => {
      const resolve = (
        service as unknown as {
          resolvePointsDiscount: (
            subtotal: number,
            payable: number,
            points: number,
          ) => { pointsUsed: number };
        }
      ).resolvePointsDiscount.bind(service);

      expect(resolve(200000, 5000, 40000).pointsUsed).toBe(5000);
      expect(resolve(200000, 0, 40000).pointsUsed).toBe(0);
    });
  });

  describe('seat hold limit', () => {
    it('rejects a hold that would push the customer past eight seats', async () => {
      seatHoldRepo.find.mockResolvedValue(
        [1, 2, 3, 4, 5, 6, 7, 8].map((seatId) => ({ seatId })),
      );

      await expect(
        service.holdSeats(customerUser.id, { showtimeId: 25, seatIds: [9] }),
      ).rejects.toMatchObject({
        response: { error: { code: 'SEAT_HOLD_LIMIT_EXCEEDED' } },
      });
      expect(redisServiceMock.holdSeatsAtomic).not.toHaveBeenCalled();
      expect(redisServiceMock.releaseLock).toHaveBeenCalled();
      // Ghế của đơn online chưa trả tiền cũng nằm trong phép đếm
      expect(seatHoldRepo.find).toHaveBeenCalledWith({
        where: expect.arrayContaining([
          expect.objectContaining({
            status: ESeatHoldStatus.CONFIRMED,
            booking: { status: 'PENDING', source: 'ONLINE' },
          }),
        ]),
      });
    });
  });

  describe('getMyActiveHold', () => {
    it('chỉ trả ghế còn hạn do đúng tài khoản giữ cả trong DB và Redis', async () => {
      const soon = new Date(Date.now() + 60_000);
      const later = new Date(Date.now() + 90_000);
      seatHoldRepo.find.mockResolvedValue([
        { seatId: 1, expiredAt: new Date(0) },
        { seatId: 2, expiredAt: soon },
        { seatId: 3, expiredAt: soon },
        { seatId: 4, expiredAt: later },
      ]);
      redisServiceMock.getSeatHolders.mockResolvedValue(
        new Map([
          [1, 10],
          [2, 11],
          [3, 10],
          [4, 10],
        ]),
      );

      await expect(service.getMyActiveHold(10, 25)).resolves.toMatchObject({
        data: { seatIds: [3, 4], expiredAt: soon },
      });
      expect(seatHoldRepo.find).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            userId: 10,
            showtimeId: 25,
            status: ESeatHoldStatus.HOLDING,
          }),
        }),
      );
      expect(redisServiceMock.getSeatHolders).toHaveBeenCalledTimes(1);
    });
  });

  describe('holdSeats', () => {
    it('chặn giữ lại ghế đã có SeatHold(CONFIRMED) trong PostgreSQL để không ghi đè ghế đã bán', async () => {
      const futureStart = new Date(Date.now() + 60 * 60 * 1000);
      showtimeRepo.findOne.mockResolvedValue({
        id: 1,
        roomId: 2,
        status: EShowtimeStatus.SCHEDULED,
        publicStartTime: futureStart,
      });
      seatRepo.find.mockResolvedValue([
        { id: 101, roomId: 2, status: ESeatStatus.EMPTY, row: 'A', number: 1 },
      ]);
      seatHoldRepo.find.mockResolvedValue([{ seatId: 101 }]);
      ticketRepo.find.mockResolvedValue([]);

      try {
        await service.holdSeats(customerUser.id, {
          showtimeId: 1,
          seatIds: [101],
        });
        fail('Kỳ vọng phải chặn ghế đã bán');
      } catch (error) {
        expect(error).toBeInstanceOf(CustomException);
        expect((error as CustomException).getStatus()).toBe(
          HttpStatus.CONFLICT,
        );
      }

      expect(redisServiceMock.holdSeatsAtomic).not.toHaveBeenCalled();
    });
  });

  describe('ghế lẻ khi giữ ghế', () => {
    beforeEach(() => {
      showtimeRepo.findOne.mockResolvedValue({
        id: 1,
        roomId: 2,
        status: EShowtimeStatus.SCHEDULED,
        publicStartTime: new Date(Date.now() + 60 * 60 * 1000),
        room: {
          id: 2,
          cinemaId: 5,
          roomType: ERoomType.STANDARD,
          status: 'ACTIVE',
        },
      });
      const row = [1, 2, 3, 4, 5].map((number) => ({
        id: number,
        roomId: 2,
        row: 'A',
        number,
        status: ESeatStatus.EMPTY,
      }));
      // Lần đầu chỉ nạp ghế được chọn, lần sau nạp cả phòng để tìm ghế lẻ
      seatRepo.find.mockResolvedValueOnce([row[1]]).mockResolvedValue(row);
      seatHoldRepo.find.mockResolvedValue([]);
      ticketRepo.find.mockResolvedValue([]);
      redisServiceMock.holdSeatsAtomic.mockResolvedValue({ acquired: true });
    });

    it('chặn khách online chừa A1 đứng một mình', async () => {
      await expect(
        service.holdSeats(customerUser.id, { showtimeId: 1, seatIds: [2] }),
      ).rejects.toMatchObject({
        response: { error: { code: 'SINGLE_SEAT_GAP' } },
      });
      expect(redisServiceMock.holdSeatsAtomic).not.toHaveBeenCalled();
    });

    it('vẫn cho nhân viên bán tại quầy', async () => {
      await expect(
        service.staffHoldSeats(
          { ...customerUser, role: EUserRole.STAFF, cinemaId: 5 },
          { showtimeId: 1, seatIds: [2] },
        ),
      ).resolves.toMatchObject({ success: true });
    });
  });

  describe('quoteBooking', () => {
    const order = { showtimeId: 1, seatIds: [101] };
    const promotion = {
      id: 4,
      code: 'GIAM',
      isActive: true,
      startDate: new Date(Date.now() - 24 * 60 * 60 * 1000),
      endDate: new Date(Date.now() + 24 * 60 * 60 * 1000),
      movieId: null,
      maxUsage: null,
      usedCount: 0,
      discountType: 'PERCENTAGE',
      discountValue: 10,
    };

    beforeEach(() => {
      redisServiceMock.getSeatHolders.mockResolvedValue(
        new Map([[101, customerUser.id]]),
      );
      showtimeRepo.findOne.mockResolvedValue({
        id: 1,
        roomId: 2,
        movieId: 3,
        status: EShowtimeStatus.SCHEDULED,
        publicStartTime: new Date(Date.now() + 60 * 60 * 1000),
        movie: { ageRating: 'P' },
        room: { roomType: ERoomType.STANDARD, status: 'ACTIVE', cinemaId: 5 },
      });
      seatRepo.find.mockResolvedValue([
        {
          id: 101,
          row: 'A',
          number: 1,
          roomId: 2,
          status: ESeatStatus.EMPTY,
          room: { roomType: ERoomType.STANDARD },
        },
      ]);
    });

    const withCode = (code: string) => ({ response: { error: { code } } });
    const audience = (audienceType: EAudienceType, seatId = 101) => ({
      ...order,
      audiences: [{ seatId, audienceType }],
    });

    it('trừ mức giảm theo loại vé và trả giá từng ghế', async () => {
      loadRules.mockResolvedValue(priceRules({ studentDiscount: 20000 }));
      queryRunnerMock.manager.findOne.mockResolvedValue({
        id: customerUser.id,
      });
      const { data } = await service.quoteBooking(
        customerUser,
        audience(EAudienceType.STUDENT),
      );
      expect(data).toMatchObject({
        ticketTotal: 60000,
        tickets: [{ seatId: 101, audienceType: 'STUDENT', price: 60000 }],
      });
    });

    it('không bán vé trẻ em cho phim T13 trở lên', async () => {
      showtimeRepo.findOne.mockResolvedValue({
        id: 1,
        roomId: 2,
        status: EShowtimeStatus.SCHEDULED,
        publicStartTime: new Date(Date.now() + 60 * 60 * 1000),
        movie: { ageRating: 'T13' },
        room: { roomType: ERoomType.STANDARD, status: 'ACTIVE' },
      });
      await expect(
        service.quoteBooking(customerUser, audience(EAudienceType.CHILD)),
      ).rejects.toMatchObject(withCode('CHILD_TICKET_NOT_ALLOWED'));
    });

    it('từ chối loại vé gắn với ghế ngoài đơn', async () => {
      await expect(
        service.quoteBooking(
          customerUser,
          audience(EAudienceType.STUDENT, 999),
        ),
      ).rejects.toMatchObject(withCode('AUDIENCE_SEAT_MISMATCH'));
    });

    it.each([
      ['PROMOTION_MIN_ORDER', { minOrderAmount: 80001 }],
      ['PROMOTION_CINEMA_MISMATCH', { cinemaIds: [6, 7] }],
    ])('từ chối mã khi không đủ điều kiện %s', async (code, condition) => {
      usePromotion({ ...promotion, ...condition });
      await expect(
        service.quoteBooking(customerUser, { ...order, promotionCode: 'GIAM' }),
      ).rejects.toMatchObject(withCode(code));
    });

    it('không cho dùng mã sinh nhật của khách khác', async () => {
      usePromotion({ ...promotion, ownerUserId: 999 });
      await expect(
        service.quoteBooking(customerUser, { ...order, promotionCode: 'GIAM' }),
      ).rejects.toMatchObject(withCode('PROMOTION_INVALID'));

      usePromotion({ ...promotion, ownerUserId: customerUser.id });
      await expect(
        service.quoteBooking(customerUser, { ...order, promotionCode: 'GIAM' }),
      ).resolves.toMatchObject({ success: true });
    });

    it('chỉ dùng số điểm cần cho phần voucher chưa giảm hết', async () => {
      queryRunnerMock.manager.findOne.mockImplementation((entity: unknown) =>
        Promise.resolve(
          entity === Promotion
            ? { ...promotion, discountValue: 95 }
            : { id: customerUser.id, loyaltyPoints: 10000 },
        ),
      );
      const { data } = await service.quoteBooking(customerUser, {
        ...order,
        promotionCode: 'GIAM',
        pointsToUse: 10000,
      });
      expect(data).toMatchObject({
        promotionDiscount: 76000,
        pointsUsed: 4000,
        totalAmount: 0,
      });
    });

    const usePromotion = (value: object) =>
      queryRunnerMock.manager.findOne.mockImplementation((entity: unknown) =>
        Promise.resolve(entity === Promotion ? value : { id: customerUser.id }),
      );

    it('trả tổng tiền sau giảm mà không ghi hay khóa dữ liệu nào', async () => {
      usePromotion(promotion);
      const { data } = await service.quoteBooking(customerUser, {
        ...order,
        promotionCode: 'GIAM',
      });

      expect(data).toMatchObject({
        ticketTotal: 80000,
        promotionDiscount: 8000,
        totalAmount: 72000,
      });
      expect(dataSourceMock.createQueryRunner).not.toHaveBeenCalled();
      expect(queryRunnerMock.manager.createQueryBuilder).not.toHaveBeenCalled();
      expect(queryRunnerMock.manager.save).not.toHaveBeenCalled();
    });

    it('báo hết lượt mã ngay ở bước xem trước', async () => {
      usePromotion({ ...promotion, maxUsage: 5, usedCount: 5 });
      await expect(
        service.quoteBooking(customerUser, {
          ...order,
          promotionCode: 'GIAM',
        }),
      ).rejects.toMatchObject({
        response: { error: { code: 'PROMOTION_EXHAUSTED' } },
      });
    });

    it('không báo giảm nhiều hơn giá trị đơn', async () => {
      usePromotion({
        ...promotion,
        discountType: 'FIXED_AMOUNT',
        discountValue: 500000,
      });
      const { data } = await service.quoteBooking(customerUser, {
        ...order,
        promotionCode: 'GIAM',
      });
      expect(data).toMatchObject({ promotionDiscount: 80000, totalAmount: 0 });
    });

    it('từ chối khi ghế đang do người khác giữ', async () => {
      redisServiceMock.getSeatHolders.mockResolvedValue(new Map([[101, 99]]));
      await expect(service.quoteBooking(customerUser, order)).rejects.toThrow(
        CustomException,
      );
      expect(dataSourceMock.createQueryRunner).not.toHaveBeenCalled();
    });
  });

  describe('khách không đăng nhập', () => {
    const guest = { role: 'GUEST' as const, guestSessionId: 'g_abc' };
    const buyer = {
      fullName: 'Khách lẻ',
      phone: '0901234567',
      email: 'khach@example.com',
    };
    const order = { showtimeId: 1, seatIds: [101] };

    beforeEach(() => {
      redisServiceMock.getSeatHolders.mockResolvedValue(
        new Map([[101, guest.guestSessionId]]),
      );
      showtimeRepo.findOne.mockResolvedValue({
        id: 1,
        roomId: 2,
        movieId: 3,
        status: EShowtimeStatus.SCHEDULED,
        publicStartTime: new Date(Date.now() + 60 * 60 * 1000),
        movie: { ageRating: 'T18' },
        room: { roomType: ERoomType.STANDARD, status: 'ACTIVE' },
      });
      seatRepo.find.mockResolvedValue([
        {
          id: 101,
          row: 'A',
          number: 1,
          roomId: 2,
          status: ESeatStatus.EMPTY,
          room: { roomType: ERoomType.STANDARD },
        },
      ]);
    });

    const create = (extra: object) =>
      service.createBooking(null, { ...order, ...extra }, undefined, guest);
    const withCode = (code: string) => ({ response: { error: { code } } });

    it.each([
      ['mã ưu đãi', { promotionCode: 'GIAM' }],
      ['điểm', { pointsToUse: 10 }],
      ['đổi bắp nước', { redeemConcessionId: 1 }],
    ])('chặn dùng %s ở cả xem trước và tạo đơn', async (_label, extra) => {
      await expect(
        service.quoteBooking(guest, { ...order, ...extra }),
      ).rejects.toMatchObject(withCode('GUEST_DISCOUNT_NOT_ALLOWED'));
      await expect(create({ ...extra, guest: buyer })).rejects.toMatchObject(
        withCode('GUEST_DISCOUNT_NOT_ALLOWED'),
      );
    });

    it('bắt buộc thông tin nhận vé và xác nhận tuổi với phim có giới hạn', async () => {
      await expect(create({})).rejects.toMatchObject(
        withCode('GUEST_INFO_REQUIRED'),
      );
      await expect(create({ guest: buyer })).rejects.toMatchObject(
        withCode('AGE_CONFIRMATION_REQUIRED'),
      );
    });

    it('vẫn cho mua không cần đăng nhập dù email đã có tài khoản', async () => {
      userRepo.exists.mockResolvedValue(true);
      seatHoldRepo.find.mockResolvedValue([]);
      queryRunnerMock.manager.findOne.mockResolvedValue(null);
      bookingRepo.findOne.mockResolvedValue({ id: 501 });

      await expect(
        create({ guest: { ...buyer, isAgeConfirmed: true } }),
      ).resolves.toMatchObject({ success: true });
      expect(userRepo.exists).not.toHaveBeenCalled();
      expect(queryRunnerMock.manager.create).toHaveBeenCalledWith(
        Booking,
        expect.objectContaining({
          userId: undefined,
          guestSessionId: 'g_abc',
          guestEmail: buyer.email,
        }),
      );
    });

    it('lưu thông tin khách vào đơn và chỉ chốt ghế của đúng phiên', async () => {
      userRepo.exists.mockResolvedValue(false);
      seatHoldRepo.find.mockResolvedValue([]);
      queryRunnerMock.manager.findOne.mockResolvedValue(null);
      bookingRepo.findOne.mockResolvedValue({ id: 500 });
      await create({ guest: { ...buyer, isAgeConfirmed: true } });

      expect(queryRunnerMock.manager.create).toHaveBeenCalledWith(
        Booking,
        expect.objectContaining({
          userId: undefined,
          guestSessionId: 'g_abc',
          guestEmail: buyer.email,
          guestPhone: buyer.phone,
          totalAmount: 80000,
        }),
      );
      expect(queryRunnerMock.manager.update).toHaveBeenCalledWith(
        SeatHold,
        expect.objectContaining({ guestSessionId: 'g_abc' }),
        expect.anything(),
      );
      // Không có tài khoản thì không gửi thông báo trong web
      expect(eventEmitterMock.emit).not.toHaveBeenCalled();
    });

    it('chặn đơn thứ hai khi cùng email hoặc số điện thoại còn đơn chờ', async () => {
      userRepo.exists.mockResolvedValue(false);
      queryRunnerMock.manager.findOne.mockResolvedValue({ id: 9 });
      await expect(
        create({ guest: { ...buyer, isAgeConfirmed: true } }),
      ).rejects.toMatchObject(withCode('PENDING_BOOKING_EXISTS'));
      expect(queryRunnerMock.manager.query).toHaveBeenCalledTimes(3);
    });

    it('phiên khách khác không xem được đơn', async () => {
      bookingRepo.findOne.mockResolvedValue({ id: 1, guestSessionId: 'g_xyz' });
      await expect(service.getBookingDetail(1, guest)).rejects.toMatchObject(
        withCode('FORBIDDEN'),
      );
    });

    it('chuyển ghế sang tài khoản khi đăng nhập', async () => {
      const expiredAt = new Date(Date.now() + 60_000);
      seatHoldRepo.find.mockResolvedValue([{ seatId: 101, expiredAt }]);
      redisServiceMock.transferSeats.mockResolvedValue(true);
      await service.claimGuestHold(
        { ...customerUser, guestSessionId: 'g_abc' },
        1,
      );
      expect(redisServiceMock.transferSeats).toHaveBeenCalledWith(
        1,
        [101],
        'g_abc',
        customerUser.id,
      );
      expect(seatHoldRepo.update).toHaveBeenCalledWith(
        expect.objectContaining({ guestSessionId: 'g_abc' }),
        { userId: customerUser.id, guestSessionId: null },
      );
    });
  });

  describe('createBooking', () => {
    it('rollback transaction và ném 409 nếu 2 request song song chỉ cập nhật được thiếu SeatHold', async () => {
      const futureStart = new Date(Date.now() + 60 * 60 * 1000);
      redisServiceMock.getSeatHolders.mockResolvedValue(
        new Map<number, number | null>([
          [101, customerUser.id],
          [102, customerUser.id],
        ]),
      );
      showtimeRepo.findOne.mockResolvedValue({
        id: 1,
        roomId: 2,
        movieId: 3,
        status: EShowtimeStatus.SCHEDULED,
        publicStartTime: futureStart,
        room: { roomType: ERoomType.STANDARD, status: 'ACTIVE' },
      });
      seatRepo.find.mockResolvedValue([
        {
          id: 101,
          row: 'A',
          number: 1,
          roomId: 2,
          status: ESeatStatus.EMPTY,
          room: { roomType: ERoomType.STANDARD },
        },
        {
          id: 102,
          row: 'A',
          number: 2,
          roomId: 2,
          status: ESeatStatus.EMPTY,
          room: { roomType: ERoomType.STANDARD },
        },
      ]);
      queryRunnerMock.manager.findOne.mockImplementation((entity: unknown) =>
        Promise.resolve(entity === User ? { id: customerUser.id } : null),
      );
      // Chỉ cập nhật được 1/2 ghế -> phải rollback toàn bộ transaction
      queryRunnerMock.manager.update.mockResolvedValue({ affected: 1 });

      await expect(
        service.createBooking(customerUser.id, {
          showtimeId: 1,
          seatIds: [101, 102],
        }),
      ).rejects.toThrow(CustomException);

      expect(queryRunnerMock.rollbackTransaction).toHaveBeenCalledTimes(1);
      expect(queryRunnerMock.commitTransaction).not.toHaveBeenCalled();
      // Giá được chốt lên ghế cùng lúc tạo đơn
      expect(queryRunnerMock.manager.update).toHaveBeenCalledWith(
        SeatHold,
        expect.anything(),
        expect.objectContaining({ price: 80000, ticketPriceId: 6 }),
      );
    });

    describe('one pending order per customer', () => {
      beforeEach(() => {
        redisServiceMock.getSeatHolders.mockResolvedValue(new Map([[101, 10]]));
        showtimeRepo.findOne.mockResolvedValue({
          id: 1,
          roomId: 2,
          status: EShowtimeStatus.SCHEDULED,
          publicStartTime: new Date(Date.now() + 3_600_000),
          room: { roomType: ERoomType.STANDARD, status: 'ACTIVE' },
        });
        seatRepo.find.mockResolvedValue([
          {
            id: 101,
            row: 'A',
            number: 1,
            roomId: 2,
            status: ESeatStatus.EMPTY,
          },
        ]);
        queryRunnerMock.manager.findOne.mockResolvedValue({
          id: 10,
          bookingCode: 'BK-OLD',
        });
        seatHoldRepo.find.mockResolvedValue([]);
      });

      it('blocks a customer who still has an unpaid order', async () => {
        await expect(
          service.createBooking(10, { showtimeId: 1, seatIds: [101] }),
        ).rejects.toMatchObject({
          response: { error: { code: 'PENDING_BOOKING_EXISTS' } },
        });
        // Khóa dòng khách trước khi kiểm tra để hai yêu cầu song song phải xếp hàng
        expect(queryRunnerMock.manager.findOne).toHaveBeenNthCalledWith(
          1,
          User,
          expect.objectContaining({ lock: { mode: 'pessimistic_write' } }),
        );
        expect(queryRunnerMock.manager.save).not.toHaveBeenCalled();
      });

      it('does not limit staff at the counter', async () => {
        await expect(
          service.createBooking(null, { showtimeId: 1, seatIds: [101] }, 10),
        ).resolves.toMatchObject({ success: true });
      });
    });
  });

  describe('Chống IDOR (getBookingDetail & cancelBooking)', () => {
    it('chặn khách hàng khác xem chi tiết đơn đặt vé không thuộc sở hữu (403)', async () => {
      bookingRepo.findOne.mockResolvedValue({
        id: 88,
        userId: customerUser.id,
        staffId: null,
      });

      try {
        await service.getBookingDetail(88, otherCustomer);
        fail('Kỳ vọng phải chặn IDOR 403');
      } catch (error) {
        expect(error).toBeInstanceOf(CustomException);
        expect((error as CustomException).getStatus()).toBe(
          HttpStatus.FORBIDDEN,
        );
      }
    });

    it('chặn khách hàng khác hủy đơn PENDING của chủ đơn và rollback transaction', async () => {
      queryRunnerMock.manager.findOne.mockResolvedValue({
        id: 88,
        userId: customerUser.id,
        staffId: null,
        status: EBookingStatus.PENDING,
      });

      try {
        await service.cancelBooking(88, otherCustomer);
        fail('Kỳ vọng phải chặn IDOR 403');
      } catch (error) {
        expect(error).toBeInstanceOf(CustomException);
        expect((error as CustomException).getStatus()).toBe(
          HttpStatus.FORBIDDEN,
        );
      }

      expect(queryRunnerMock.rollbackTransaction).toHaveBeenCalledTimes(1);
    });

    it('cho phép chủ đơn hủy đơn PENDING, hoàn điểm + voucher + kho và nhả khóa ghế theo owner', async () => {
      queryRunnerMock.manager.findOne.mockResolvedValue({
        id: 90,
        userId: customerUser.id,
        staffId: null,
        showtimeId: 5,
        promotionId: 12,
        bookingCode: 'BK-TEST-01',
        pointsUsed: 5000,
        loyaltyPoints: 1000,
        status: EBookingStatus.PENDING,
        // Cùng một mock trả lời cho cả truy vấn suất chiếu khi tìm rạp để trả kho
        room: { cinemaId: 5 },
      });
      queryRunnerMock.manager.find
        .mockResolvedValueOnce([
          { id: 1, seatId: 101 },
          { id: 2, seatId: 102 },
        ])
        .mockResolvedValueOnce([{ productId: 4, quantity: 2 }]);
      seatHoldRepo.find.mockResolvedValue([]);

      const result = await service.cancelBooking(90, customerUser);

      expect(result.success).toBe(true);
      expect(queryRunnerMock.commitTransaction).toHaveBeenCalledTimes(1);
      expect(queryRunnerMock.manager.insert).toHaveBeenCalledWith(
        PointTransaction,
        expect.objectContaining({
          type: 'RETURNED',
          amount: 5000,
          balanceAfter: 6000,
        }),
      );
      expect(queryRunnerMock.manager.update).toHaveBeenCalledWith(
        Booking,
        { id: 90 },
        { status: EBookingStatus.CANCELLED },
      );
      expect(queryRunnerMock.manager.update).toHaveBeenCalledWith(
        SeatHold,
        { id: In([1, 2]) },
        { status: ESeatHoldStatus.RELEASED },
      );
      expect(redisServiceMock.releaseSeatsByOwner).toHaveBeenCalledWith(
        5,
        [101, 102],
        customerUser.id,
      );
    });
  });

  describe('bán vé tại quầy', () => {
    const staff: IAuthenticatedUser = {
      ...customerUser,
      id: 7,
      role: EUserRole.STAFF,
      cinemaId: 5,
    };
    const minutesAgo = (minutes: number) =>
      new Date(Date.now() - minutes * 60 * 1000);
    const openShowtime = (publicStartTime: Date) =>
      showtimeRepo.findOne.mockResolvedValue({
        id: 1,
        roomId: 2,
        movieId: 3,
        status: EShowtimeStatus.ACTIVE,
        publicStartTime,
        movie: { ageRating: 'P' },
        room: { roomType: ERoomType.STANDARD, status: 'ACTIVE', cinemaId: 5 },
      });

    beforeEach(() => {
      openShowtime(new Date(Date.now() + 60 * 60 * 1000));
      seatRepo.find.mockResolvedValue([
        { id: 101, roomId: 2, status: ESeatStatus.EMPTY, row: 'A', number: 1 },
      ]);
      seatHoldRepo.find.mockResolvedValue([]);
      ticketRepo.find.mockResolvedValue([]);
      redisServiceMock.holdSeatsAtomic.mockResolvedValue({ acquired: true });
      redisServiceMock.getSeatHolders.mockResolvedValue(
        new Map([[101, staff.id]]),
      );
    });

    it('bán được trong 15 phút sau giờ chiếu, khách online thì không', async () => {
      openShowtime(minutesAgo(14));
      const seats = { showtimeId: 1, seatIds: [101] };
      await expect(service.staffHoldSeats(staff, seats)).resolves.toMatchObject(
        { success: true },
      );
      await expect(
        service.holdSeats(customerUser.id, seats),
      ).rejects.toMatchObject({
        response: { error: { code: 'SHOWTIME_ALREADY_STARTED' } },
      });
    });

    it('quá 15 phút thì quầy cũng ngừng bán', async () => {
      openShowtime(minutesAgo(16));
      await expect(
        service.staffHoldSeats(staff, { showtimeId: 1, seatIds: [101] }),
      ).rejects.toMatchObject({
        response: { error: { code: 'SHOWTIME_ALREADY_STARTED' } },
      });
    });

    it.each([
      { promotionCode: 'GIAM' },
      { pointsToUse: 100 },
      { redeemConcessionId: 4 },
    ])('khách vãng lai không dùng được ưu đãi %o', async (discount) => {
      await expect(
        service.staffQuoteBooking(staff, {
          showtimeId: 1,
          seatIds: [101],
          ...discount,
        }),
      ).rejects.toMatchObject({
        response: { error: { code: 'USER_REQUIRED' } },
      });
    });

    it('không nhận tài khoản nội bộ hoặc bị khóa làm khách của đơn', async () => {
      userRepo.exists.mockResolvedValue(false);
      await expect(
        service.staffQuoteBooking(staff, {
          showtimeId: 1,
          seatIds: [101],
          customerId: 1,
        }),
      ).rejects.toMatchObject({
        response: { error: { code: 'USER_NOT_FOUND' } },
      });
      expect(userRepo.exists).toHaveBeenCalledWith({
        where: { id: 1, role: 'CUSTOMER', status: 'ACTIVE' },
      });
    });

    it('chỉ xét kho của đúng rạp có suất chiếu', async () => {
      concessionRepo.find.mockResolvedValue([
        { id: 4, name: 'Bắp', price: 50000, isActive: true },
      ]);
      concessionStockRepo.find.mockResolvedValue([
        { productId: 4, quantity: 1 },
      ]);
      const order = { showtimeId: 1, seatIds: [101] };
      await expect(
        service.staffQuoteBooking(staff, {
          ...order,
          concessions: [{ productId: 4, quantity: 2 }],
        }),
      ).rejects.toMatchObject({
        response: { error: { code: 'INSUFFICIENT_CONCESSION_STOCK' } },
      });
      expect(concessionStockRepo.find).toHaveBeenCalledWith({
        where: { cinemaId: 5, productId: In([4]) },
      });
    });
  });
});
