import { HttpStatus } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { CustomException } from '../../core/exceptions/custom.exception';
import { Booking } from '../booking/entities/booking.entity';
import { Cinema } from '../cinema/entities/cinema.entity';
import { Movie } from '../movie/entities/movie.entity';
import { EMovieStatus } from '../movie/enums/movie.enum';
import { Showtime } from '../showtime/entities/showtime.entity';
import { Ticket } from '../ticket/entities/ticket.entity';
import { GetRevenueQueryDto } from './dto/statistics-query.dto';
import { StatisticsService } from './statistics.service';

interface MockQueryBuilder {
  select: jest.Mock;
  addSelect: jest.Mock;
  leftJoin: jest.Mock;
  innerJoin: jest.Mock;
  where: jest.Mock;
  andWhere: jest.Mock;
  groupBy: jest.Mock;
  addGroupBy: jest.Mock;
  orderBy: jest.Mock;
  addOrderBy: jest.Mock;
  offset: jest.Mock;
  limit: jest.Mock;
  getRawMany: jest.Mock;
  getRawOne: jest.Mock;
}

const createMockQueryBuilder = (): MockQueryBuilder => {
  const qb: MockQueryBuilder = {
    select: jest.fn(),
    addSelect: jest.fn(),
    leftJoin: jest.fn(),
    innerJoin: jest.fn(),
    where: jest.fn(),
    andWhere: jest.fn(),
    groupBy: jest.fn(),
    addGroupBy: jest.fn(),
    orderBy: jest.fn(),
    addOrderBy: jest.fn(),
    offset: jest.fn(),
    limit: jest.fn(),
    getRawMany: jest.fn(),
    getRawOne: jest.fn(),
  };

  qb.select.mockReturnValue(qb);
  qb.addSelect.mockReturnValue(qb);
  qb.leftJoin.mockReturnValue(qb);
  qb.innerJoin.mockReturnValue(qb);
  qb.where.mockReturnValue(qb);
  qb.andWhere.mockReturnValue(qb);
  qb.groupBy.mockReturnValue(qb);
  qb.addGroupBy.mockReturnValue(qb);
  qb.orderBy.mockReturnValue(qb);
  qb.addOrderBy.mockReturnValue(qb);
  qb.offset.mockReturnValue(qb);
  qb.limit.mockReturnValue(qb);

  return qb;
};

describe('StatisticsService (PostgreSQL)', () => {
  let service: StatisticsService;
  let bookingQb: MockQueryBuilder;
  let movieQb: MockQueryBuilder;
  let showtimeQb: MockQueryBuilder;

  const mockBookingRepo = {
    createQueryBuilder: jest.fn(),
  };
  const mockMovieRepo = {
    createQueryBuilder: jest.fn(),
    count: jest.fn(),
  };
  const mockShowtimeRepo = {
    createQueryBuilder: jest.fn(),
  };
  const mockTicketRepo = {
    count: jest.fn(),
  };
  const mockCinemaRepo = {
    count: jest.fn(),
  };

  beforeEach(async () => {
    jest.clearAllMocks();

    bookingQb = createMockQueryBuilder();
    movieQb = createMockQueryBuilder();
    showtimeQb = createMockQueryBuilder();

    mockBookingRepo.createQueryBuilder.mockReturnValue(bookingQb);
    mockMovieRepo.createQueryBuilder.mockReturnValue(movieQb);
    mockShowtimeRepo.createQueryBuilder.mockReturnValue(showtimeQb);

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        StatisticsService,
        { provide: getRepositoryToken(Booking), useValue: mockBookingRepo },
        { provide: getRepositoryToken(Movie), useValue: mockMovieRepo },
        { provide: getRepositoryToken(Showtime), useValue: mockShowtimeRepo },
        { provide: getRepositoryToken(Ticket), useValue: mockTicketRepo },
        { provide: getRepositoryToken(Cinema), useValue: mockCinemaRepo },
      ],
    }).compile();

    service = module.get<StatisticsService>(StatisticsService);
  });

  describe('getRevenueStatistics', () => {
    it('dùng hàm TO_CHAR chuẩn PostgreSQL theo múi giờ Việt Nam và chuẩn hóa số tiền', async () => {
      bookingQb.getRawMany.mockResolvedValue([
        { period: '2026-12', totalRevenue: '450000' },
        { period: '2026-11', totalRevenue: null },
      ]);

      const result = await service.getRevenueStatistics('month');

      expect(result.success).toBe(true);
      expect(result.data).toEqual([
        { period: '2026-12', revenue: 450000 },
        { period: '2026-11', revenue: 0 },
      ]);
      expect(bookingQb.addSelect).toHaveBeenCalledWith(
        "TO_CHAR(COALESCE(payment.paymentDate, booking.createdAt) AT TIME ZONE 'Asia/Ho_Chi_Minh', 'YYYY-MM')",
        'period',
      );
      expect(bookingQb.groupBy).toHaveBeenCalledWith(
        "TO_CHAR(COALESCE(payment.paymentDate, booking.createdAt) AT TIME ZONE 'Asia/Ho_Chi_Minh', 'YYYY-MM')",
      );
    });

    it('từ chối ngày bắt đầu sau ngày kết thúc', async () => {
      await expect(
        service.getRevenueStatistics({
          startDate: '2026-12-02',
          endDate: '2026-12-01',
        } as GetRevenueQueryDto),
      ).rejects.toMatchObject({ status: HttpStatus.BAD_REQUEST });
    });

    it('ném CustomException 500 khi truy vấn PostgreSQL gặp lỗi', async () => {
      bookingQb.getRawMany.mockRejectedValue(new Error('pg error'));

      await expect(service.getRevenueStatistics('day')).rejects.toMatchObject({
        status: HttpStatus.INTERNAL_SERVER_ERROR,
      });
      await expect(service.getRevenueStatistics('day')).rejects.toBeInstanceOf(
        CustomException,
      );
    });
  });

  describe('getMoviePerformance', () => {
    it('trả mảng rỗng kèm pagination và không gọi query showtimes nếu chưa có phim', async () => {
      mockMovieRepo.count.mockResolvedValue(0);
      movieQb.getRawMany.mockResolvedValue([]);

      const result = await service.getMoviePerformance({
        page: 1,
        pageSize: 10,
      });

      expect(result.success).toBe(true);
      expect(result.data).toEqual([]);
      expect(result.pagination).toEqual({
        page: 1,
        pageSize: 10,
        totalItems: 0,
        totalPages: 0,
      });
      expect(mockShowtimeRepo.createQueryBuilder).not.toHaveBeenCalled();
    });

    it('lấy doanh thu theo tổng đơn và tỷ lệ lấp đầy theo suất đã chiếu', async () => {
      mockMovieRepo.count.mockResolvedValue(1);
      movieQb.getRawMany.mockResolvedValue([
        {
          id: 1,
          title: 'Dune',
          poster: 'https://cdn.example/dune.jpg',
          ticketsSold: '90',
        },
      ]);
      showtimeQb.getRawMany.mockResolvedValue([
        { movieId: 1, totalCapacity: '160', soldSeats: '40' },
      ]);
      bookingQb.getRawMany.mockResolvedValue([
        { movieId: 1, revenue: '4000000' },
      ]);

      const result = await service.getMoviePerformance({
        page: 1,
        pageSize: 10,
      });

      expect(result.success).toBe(true);
      expect(result.data).toEqual([
        {
          id: 1,
          title: 'Dune',
          poster: 'https://cdn.example/dune.jpg',
          ticketsSold: 90,
          revenue: 4000000,
          occupancyRate: 25,
        },
      ]);
      expect(mockShowtimeRepo.createQueryBuilder).toHaveBeenCalledTimes(1);
      expect(showtimeQb.andWhere).toHaveBeenCalledWith(
        'showtime.status = :completed',
        { completed: 'COMPLETED' },
      );
    });
  });

  describe('getSummary', () => {
    it('chỉ lọc đúng enum EMovieStatus.NOW_SHOWING và xử lý doanh thu rỗng an toàn', async () => {
      bookingQb.getRawOne.mockResolvedValue({ totalRevenue: null });
      mockTicketRepo.count.mockResolvedValue(12);
      mockCinemaRepo.count.mockResolvedValue(3);
      mockMovieRepo.count.mockResolvedValue(5);

      const result = await service.getSummary();

      expect(result.success).toBe(true);
      expect(result.data).toEqual({
        revenue: 0,
        tickets: 12,
        cinemas: 3,
        activeMovies: 5,
      });
      expect(mockMovieRepo.count).toHaveBeenCalledWith({
        where: {
          status: expect.objectContaining({
            _value: [EMovieStatus.NOW_SHOWING],
          }),
        },
      });
    });
  });
});
