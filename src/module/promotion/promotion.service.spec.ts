import { HttpStatus } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { CustomException } from '../../core/exceptions/custom.exception';
import { Booking } from '../booking/entities/booking.entity';
import { Movie } from '../movie/entities/movie.entity';
import { RedisService } from '../redis/redis.service';
import { Promotion } from './entities/promotion.entity';
import { EDiscountType } from './enums/promotion.enum';
import { PromotionService } from './promotion.service';

describe('PromotionService', () => {
  let service: PromotionService;
  let promoRepoMock: {
    findOne: jest.Mock;
    findAndCount: jest.Mock;
    createQueryBuilder: jest.Mock;
    create: jest.Mock;
    save: jest.Mock;
    remove: jest.Mock;
  };
  let movieRepoMock: { findOne: jest.Mock };
  let bookingRepoMock: { count: jest.Mock };
  let redisServiceMock: { del: jest.Mock };
  let eventEmitterMock: { emit: jest.Mock };

  beforeEach(async () => {
    promoRepoMock = {
      findOne: jest.fn(),
      findAndCount: jest.fn(),
      createQueryBuilder: jest.fn(),
      create: jest.fn((data: unknown) => data),
      save: jest.fn((data: unknown) => Promise.resolve(data)),
      remove: jest.fn(),
    };
    movieRepoMock = { findOne: jest.fn() };
    bookingRepoMock = { count: jest.fn() };
    redisServiceMock = { del: jest.fn().mockResolvedValue(undefined) };
    eventEmitterMock = { emit: jest.fn() };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        PromotionService,
        { provide: getRepositoryToken(Promotion), useValue: promoRepoMock },
        { provide: getRepositoryToken(Movie), useValue: movieRepoMock },
        { provide: getRepositoryToken(Booking), useValue: bookingRepoMock },
        { provide: RedisService, useValue: redisServiceMock },
        { provide: EventEmitter2, useValue: eventEmitterMock },
      ],
    }).compile();

    service = module.get<PromotionService>(PromotionService);
  });

  describe('create', () => {
    it('chặn tạo mã giảm phần trăm lớn hơn 100%', async () => {
      await expect(
        service.create({
          code: 'SALE150',
          discountType: EDiscountType.PERCENTAGE,
          discountValue: 150,
          startDate: '2026-12-01',
          endDate: '2026-12-31',
        }),
      ).rejects.toMatchObject({ status: HttpStatus.BAD_REQUEST });
    });

    it('chặn tạo khuyến mãi khi endDate nhỏ hơn startDate', async () => {
      await expect(
        service.create({
          code: 'BADDATE',
          discountType: EDiscountType.FIXED_AMOUNT,
          discountValue: 20000,
          startDate: '2026-12-20',
          endDate: '2026-12-10',
        }),
      ).rejects.toBeInstanceOf(CustomException);
    });
  });

  describe('checkPromotion', () => {
    const getTodayVnDateStr = (): string =>
      new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Ho_Chi_Minh',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).format(new Date());

    it('chấp nhận mã khuyến mãi trong suốt ngày cuối cùng endDate theo múi giờ Việt Nam', async () => {
      const todayStr = getTodayVnDateStr();
      promoRepoMock.findOne.mockResolvedValue({
        id: 1,
        code: 'TODAY20',
        discountType: EDiscountType.PERCENTAGE,
        discountValue: 20,
        description: 'Giảm 20%',
        isActive: true,
        startDate: todayStr,
        endDate: todayStr,
        maxUsage: 100,
        usedCount: 5,
        movieId: null,
      });

      const result = await service.checkPromotion({ code: ' today20 ' });

      expect(result.success).toBe(true);
      expect(result.data?.code).toBe('TODAY20');
      expect(result.data?.discountValue).toBe(20);
    });

    it('chặn bypass movieId khi khuyến mãi chỉ áp dụng cho 1 phim cụ thể mà client bỏ trống movieId', async () => {
      const todayStr = getTodayVnDateStr();
      promoRepoMock.findOne.mockResolvedValue({
        id: 2,
        code: 'DUNEONLY',
        discountType: EDiscountType.FIXED_AMOUNT,
        discountValue: 30000,
        isActive: true,
        startDate: todayStr,
        endDate: todayStr,
        maxUsage: 50,
        usedCount: 0,
        movieId: 99,
      });

      await expect(
        service.checkPromotion({ code: 'DUNEONLY' }),
      ).rejects.toThrow(CustomException);

      await expect(
        service.checkPromotion({ code: 'DUNEONLY', movieId: 50 }),
      ).rejects.toThrow(CustomException);
    });

    it('từ chối khi mã khuyến mãi đã hết lượt sử dụng', async () => {
      const todayStr = getTodayVnDateStr();
      promoRepoMock.findOne.mockResolvedValue({
        id: 3,
        code: 'FULLUSE',
        discountType: EDiscountType.FIXED_AMOUNT,
        discountValue: 15000,
        isActive: true,
        startDate: todayStr,
        endDate: todayStr,
        maxUsage: 10,
        usedCount: 10,
        movieId: null,
      });

      await expect(
        service.checkPromotion({ code: 'FULLUSE' }),
      ).rejects.toBeInstanceOf(CustomException);
    });
  });

  describe('findPublicActive', () => {
    it('chỉ trả các trường công khai, tính remainingUsage và phân trang đúng', async () => {
      const qbMock = {
        leftJoinAndSelect: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        addOrderBy: jest.fn().mockReturnThis(),
        skip: jest.fn().mockReturnThis(),
        take: jest.fn().mockReturnThis(),
        getManyAndCount: jest.fn().mockResolvedValue([
          [
            {
              id: 7,
              code: 'WEEKEND20',
              description: 'Giảm 20% cuối tuần',
              discountType: EDiscountType.PERCENTAGE,
              discountValue: 20,
              startDate: new Date('2026-12-01'),
              endDate: new Date('2026-12-31'),
              maxUsage: 100,
              usedCount: 35,
              isActive: true,
              movieId: 5,
              movie: {
                id: 5,
                title: 'Địa Đạo',
                posterUrl: 'https://cdn.example.com/poster.jpg',
              },
            },
          ],
          1,
        ]),
      };
      promoRepoMock.createQueryBuilder.mockReturnValue(qbMock);

      const response = await service.findPublicActive({
        page: 1,
        pageSize: 12,
      });

      expect(response.success).toBe(true);
      expect(response.pagination).toEqual({
        page: 1,
        pageSize: 12,
        totalItems: 1,
        totalPages: 1,
      });
      expect(response.data?.[0]).toEqual(
        expect.objectContaining({
          id: 7,
          code: 'WEEKEND20',
          remainingUsage: 65,
          movie: {
            id: 5,
            title: 'Địa Đạo',
            posterUrl: 'https://cdn.example.com/poster.jpg',
          },
        }),
      );
      expect(response.data?.[0]).not.toHaveProperty('usedCount');
    });
  });
});
