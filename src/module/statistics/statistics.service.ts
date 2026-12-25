import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Not, Repository } from 'typeorm';
import { ApiResponse } from '../../core/dto/ApiResponse.dto';
import {
  DEFAULT_PAGE,
  DEFAULT_PAGE_SIZE,
} from '../../core/dto/pagination-query.dto';
import { CustomException } from '../../core/exceptions/custom.exception';
import { Booking } from '../booking/entities/booking.entity';
import { EBookingStatus } from '../booking/enums/booking.enum';
import { Cinema } from '../cinema/entities/cinema.entity';
import { ECinemaStatus } from '../cinema/enums/cinema.enum';
import { Movie } from '../movie/entities/movie.entity';
import { EMovieStatus } from '../movie/enums/movie.enum';
import { Showtime } from '../showtime/entities/showtime.entity';
import { EShowtimeStatus } from '../showtime/enums/EShowTimeStatus.enum';
import { Ticket } from '../ticket/entities/ticket.entity';
import { ETicketStatus } from '../ticket/enums/ticket.enum';
import {
  ERevenueTimeFrame,
  GetMoviePerformanceQueryDto,
  GetRevenueQueryDto,
} from './dto/statistics-query.dto';

export type RevenueTimeFrame = 'day' | 'week' | 'month' | 'year';

export interface RevenueStatisticItem {
  period: string;
  revenue: number;
}

export interface MoviePerformanceItem {
  id: number;
  title: string;
  poster: string | null;
  ticketsSold: number;
  revenue: number;
  occupancyRate: number;
}

export interface DashboardSummaryData {
  revenue: number;
  tickets: number;
  cinemas: number;
  activeMovies: number;
}

interface RawRevenueRow {
  period: string;
  totalRevenue: string | null;
}

interface RawMoviePerformanceRow {
  id: string | number;
  title: string;
  poster: string | null;
  ticketsSold: string | null;
}

interface RawMovieRevenueRow {
  movieId: string | number;
  revenue: string | null;
}

interface RawMovieCapacityRow {
  movieId: string | number;
  soldSeats: string | null;
  totalCapacity: string | null;
}

interface RawSummaryRevenueRow {
  totalRevenue: string | null;
}

const VIETNAM_TIMEZONE = 'Asia/Ho_Chi_Minh';
const VIETNAM_OFFSET = '+07:00';
// Doanh thu tính vào ngày khách trả tiền; đơn cũ thiếu ngày trả thì dùng ngày đặt
const PAID_AT = 'COALESCE(payment.paymentDate, booking.createdAt)';

const POSTGRES_PERIOD_FORMATS: Record<RevenueTimeFrame, string> = {
  day: 'YYYY-MM-DD',
  week: 'IYYY-IW',
  month: 'YYYY-MM',
  year: 'YYYY',
};

@Injectable()
export class StatisticsService {
  private readonly logger = new Logger(StatisticsService.name);

  constructor(
    @InjectRepository(Booking)
    private readonly bookingRepository: Repository<Booking>,
    @InjectRepository(Movie)
    private readonly movieRepository: Repository<Movie>,
    @InjectRepository(Showtime)
    private readonly showtimeRepository: Repository<Showtime>,
    @InjectRepository(Ticket)
    private readonly ticketRepository: Repository<Ticket>,
    @InjectRepository(Cinema)
    private readonly cinemaRepository: Repository<Cinema>,
  ) {}

  /**
   * Thống kê doanh thu đơn hàng đã thanh toán theo khung thời gian (ngày/tuần/tháng/năm)
   * dựa trên múi giờ Việt Nam (Asia/Ho_Chi_Minh) bằng hàm TO_CHAR của PostgreSQL.
   *
   * @param query Khung thời gian gom nhóm cùng khoảng ngày lọc tùy chọn
   * @returns Danh sách kỳ thống kê và tổng doanh thu tương ứng
   * @throws CustomException (500) Khi truy vấn thống kê gặp lỗi hệ thống
   */
  async getRevenueStatistics(
    query: GetRevenueQueryDto | RevenueTimeFrame = ERevenueTimeFrame.MONTH,
  ): Promise<ApiResponse<RevenueStatisticItem[]>> {
    try {
      const timeFrame: RevenueTimeFrame =
        typeof query === 'string'
          ? query
          : (query.timeFrame ?? ERevenueTimeFrame.MONTH);
      const startDate = typeof query === 'string' ? undefined : query.startDate;
      const endDate = typeof query === 'string' ? undefined : query.endDate;

      if (
        startDate &&
        endDate &&
        endDate.slice(0, 10) < startDate.slice(0, 10)
      ) {
        throw new CustomException(
          HttpStatus.BAD_REQUEST,
          'INVALID_DATE_RANGE',
          'Ngày bắt đầu không được sau ngày kết thúc',
        );
      }

      // Bước 1: Ánh xạ khung thời gian qua bảng trắng cố định để chống SQL injection trong biểu thức TO_CHAR
      const pgFormat =
        POSTGRES_PERIOD_FORMATS[timeFrame] ?? POSTGRES_PERIOD_FORMATS.month;
      const periodExpression = `TO_CHAR(${PAID_AT} AT TIME ZONE '${VIETNAM_TIMEZONE}', '${pgFormat}')`;

      // Bước 2: Xây dựng truy vấn tổng hợp doanh thu đơn PAID theo từng kỳ trên PostgreSQL
      const qb = this.bookingRepository
        .createQueryBuilder('booking')
        .leftJoin('booking.payment', 'payment')
        // Cộng tổng doanh thu, mặc định trả 0 nếu không có bản ghi khớp
        .select('COALESCE(SUM(booking.totalAmount), 0)', 'totalRevenue')
        // Gom nhóm theo chuỗi thời gian đã chuyển về múi giờ Việt Nam
        .addSelect(periodExpression, 'period')
        // Chỉ thống kê các đơn hàng đã thanh toán hoàn tất
        .where('booking.status = :status', { status: EBookingStatus.PAID });

      if (startDate) {
        const startBound = new Date(
          `${startDate.slice(0, 10)}T00:00:00.000${VIETNAM_OFFSET}`,
        );
        qb.andWhere(`${PAID_AT} >= :startBound`, { startBound });
      }

      if (endDate) {
        const endBound = new Date(
          `${endDate.slice(0, 10)}T23:59:59.999${VIETNAM_OFFSET}`,
        );
        qb.andWhere(`${PAID_AT} <= :endBound`, { endBound });
      }

      const rawData = await qb
        // Nhóm và sắp xếp tăng dần theo kỳ thống kê
        .groupBy(periodExpression)
        .orderBy('period', 'ASC')
        .getRawMany<RawRevenueRow>();

      const formattedData: RevenueStatisticItem[] = rawData.map((item) => ({
        period: item.period,
        revenue: Number(item.totalRevenue) || 0,
      }));

      return new ApiResponse(
        true,
        'Lấy thống kê doanh thu thành công',
        formattedData,
      );
    } catch (error) {
      // Lỗi do người dùng chọn sai ngày phải giữ nguyên thông báo
      if (error instanceof CustomException) {
        throw error;
      }
      this.logger.error('Lỗi khi truy vấn thống kê doanh thu', error);
      throw new CustomException(
        HttpStatus.INTERNAL_SERVER_ERROR,
        'STATISTICS_ERROR',
        'Lỗi khi lấy thống kê doanh thu',
      );
    }
  }

  /**
   * Thống kê hiệu suất bán vé, doanh thu và tỷ lệ lấp đầy ghế của từng phim có phân trang.
   * Dùng SQL aggregate SUM(room.totalSeats) GROUP BY movieId thay vì tải entity về RAM.
   *
   * @param query Tham số phân trang (page, pageSize)
   * @returns Danh sách hiệu suất các bộ phim sắp xếp giảm dần theo số vé bán ra kèm phân trang
   * @throws CustomException (500) Khi truy vấn thống kê gặp lỗi hệ thống
   */
  async getMoviePerformance(
    query?: GetMoviePerformanceQueryDto,
  ): Promise<ApiResponse<MoviePerformanceItem[]>> {
    try {
      const page = query?.page ?? DEFAULT_PAGE;
      const pageSize = query?.pageSize ?? DEFAULT_PAGE_SIZE;
      const offset = (page - 1) * pageSize;

      // Bước 1: Đếm tổng số phim và tổng hợp vé bán ra + doanh thu theo trang bằng SQL PostgreSQL
      const totalItems = await this.movieRepository.count();

      const moviesStats = await this.movieRepository
        .createQueryBuilder('movie')
        // Nối bảng suất chiếu, vé chưa hủy và đơn đã thanh toán để tính chính xác doanh thu thực
        .leftJoin('movie.showtimes', 'showtime')
        .leftJoin(
          'showtime.tickets',
          'ticket',
          'ticket.status != :ticketStatus',
          { ticketStatus: ETicketStatus.CANCELLED },
        )
        .leftJoin(
          'ticket.booking',
          'booking',
          'booking.status = :bookingStatus',
          { bookingStatus: EBookingStatus.PAID },
        )
        .select('movie.id', 'id')
        .addSelect('movie.title', 'title')
        .addSelect('movie.posterUrl', 'poster')
        // Đếm số vé thuộc đơn PAID để không tính vé chưa hoàn tất thanh toán
        .addSelect(
          'COUNT(CASE WHEN booking.id IS NOT NULL THEN ticket.id END)',
          'ticketsSold',
        )
        // Liệt kê đủ các cột không aggregate theo chuẩn GROUP BY nghiêm ngặt của PostgreSQL
        .groupBy('movie.id')
        .addGroupBy('movie.title')
        .addGroupBy('movie.posterUrl')
        .orderBy(
          'COUNT(CASE WHEN booking.id IS NOT NULL THEN ticket.id END)',
          'DESC',
        )
        .addOrderBy('movie.id', 'DESC')
        .offset(offset)
        .limit(pageSize)
        .getRawMany<RawMoviePerformanceRow>();

      const totalPages = Math.ceil(totalItems / pageSize);
      if (moviesStats.length === 0) {
        return new ApiResponse(
          true,
          'Lấy thống kê hiệu suất phim thành công',
          [],
          { page, pageSize, totalItems, totalPages },
        );
      }

      // Bước 2: Doanh thu tính theo tổng tiền đơn (gồm bắp nước, đã trừ giảm giá) để cộng các phim ra đúng tổng.
      // Tách khỏi truy vấn vé ở trên vì nối thêm bảng vé sẽ nhân tổng tiền theo số ghế
      const movieIds = moviesStats.map((stat) => Number(stat.id));
      const revenueRows = await this.bookingRepository
        .createQueryBuilder('booking')
        .innerJoin('booking.showtime', 'showtime')
        .select('showtime.movieId', 'movieId')
        .addSelect('COALESCE(SUM(booking.totalAmount), 0)', 'revenue')
        .where('showtime.movieId IN (:...movieIds)', { movieIds })
        .andWhere('booking.status = :paid', { paid: EBookingStatus.PAID })
        .groupBy('showtime.movieId')
        .getRawMany<RawMovieRevenueRow>();
      const revenueByMovieId = new Map<number, number>(
        revenueRows.map((row) => [
          Number(row.movieId),
          Number(row.revenue) || 0,
        ]),
      );

      // Tỷ lệ lấp đầy chỉ tính suất đã chiếu xong; suất sắp tới còn đang bán nên chưa nói lên điều gì
      const capacityRows = await this.showtimeRepository
        .createQueryBuilder('showtime')
        .innerJoin('showtime.room', 'room')
        .select('showtime.movieId', 'movieId')
        .addSelect('COALESCE(SUM(room.totalSeats), 0)', 'totalCapacity')
        .addSelect(
          `COALESCE(SUM((SELECT COUNT(*) FROM "tickets" t WHERE t."showtimeId" = showtime.id AND t."status" <> 'CANCELLED')), 0)`,
          'soldSeats',
        )
        .where('showtime.movieId IN (:...movieIds)', { movieIds })
        .andWhere('showtime.status = :completed', {
          completed: EShowtimeStatus.COMPLETED,
        })
        .groupBy('showtime.movieId')
        .getRawMany<RawMovieCapacityRow>();

      const occupancyByMovieId = new Map<number, number>(
        capacityRows.map((row) => {
          const capacity = Number(row.totalCapacity) || 0;
          const sold = Number(row.soldSeats) || 0;
          return [
            Number(row.movieId),
            capacity > 0 ? Math.round((sold / capacity) * 100) : 0,
          ];
        }),
      );

      // Bước 3: Tính tỷ lệ lấp đầy (Occupancy Rate) và chuẩn hóa dữ liệu trả về
      const performanceData: MoviePerformanceItem[] = moviesStats.map(
        (stat) => {
          const movieId = Number(stat.id);
          return {
            id: movieId,
            title: stat.title,
            poster: stat.poster,
            ticketsSold: Number(stat.ticketsSold) || 0,
            revenue: revenueByMovieId.get(movieId) ?? 0,
            occupancyRate: occupancyByMovieId.get(movieId) ?? 0,
          };
        },
      );

      return new ApiResponse(
        true,
        'Lấy thống kê hiệu suất phim thành công',
        performanceData,
        { page, pageSize, totalItems, totalPages },
      );
    } catch (error) {
      this.logger.error('Lỗi khi truy vấn thống kê hiệu suất phim', error);
      throw new CustomException(
        HttpStatus.INTERNAL_SERVER_ERROR,
        'STATISTICS_ERROR',
        'Lỗi khi lấy thống kê hiệu suất phim',
      );
    }
  }

  /**
   * Lấy các chỉ số tổng quan nhanh cho Dashboard quản trị
   * (tổng doanh thu, tổng vé hợp lệ đã bán, tổng rạp, tổng phim đang chiếu).
   */
  async getSummary(): Promise<ApiResponse<DashboardSummaryData>> {
    try {
      const [revenueRow, totalTickets, totalCinemas, activeMovies] =
        await Promise.all([
          this.bookingRepository
            .createQueryBuilder('booking')
            .select('COALESCE(SUM(booking.totalAmount), 0)', 'totalRevenue')
            .where('booking.status = :status', { status: EBookingStatus.PAID })
            .getRawOne<RawSummaryRevenueRow>(),
          // Loại trừ vé bị hủy để đồng bộ số liệu với thống kê hiệu suất phim
          this.ticketRepository.count({
            where: {
              status: Not(ETicketStatus.CANCELLED),
              booking: { status: EBookingStatus.PAID },
            },
            relations: ['booking'],
          }),
          this.cinemaRepository.count({
            where: { status: ECinemaStatus.ACTIVE },
          }),
          this.movieRepository.count({
            where: { status: In([EMovieStatus.NOW_SHOWING]) },
          }),
        ]);

      return new ApiResponse(true, 'Lấy tổng quan thành công', {
        revenue: Number(revenueRow?.totalRevenue) || 0,
        tickets: totalTickets,
        cinemas: totalCinemas,
        activeMovies,
      });
    } catch (error) {
      this.logger.error('Lỗi khi truy vấn tổng quan thống kê', error);
      throw new CustomException(
        HttpStatus.INTERNAL_SERVER_ERROR,
        'STATISTICS_ERROR',
        'Lỗi khi lấy tổng quan',
      );
    }
  }
}
