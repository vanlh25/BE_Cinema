import { Injectable, HttpStatus, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { Booking } from '../booking/entities/booking.entity';
import { Movie } from '../movie/entities/movie.entity';
import { Showtime } from '../showtime/entities/showtime.entity';
import { Ticket } from '../ticket/entities/ticket.entity';
import { Cinema } from '../cinema/entities/cinema.entity';
import { ApiResponse } from '../../core/dto/ApiResponse.dto';
import { CustomException } from '../../core/exceptions/custom.exception';
import { EBookingStatus } from '../booking/enums/booking.enum';
import { EMovieStatus } from '../movie/enums/movie.enum';
import { ETicketStatus } from '../ticket/enums/ticket.enum';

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
  revenue: string | null;
}

interface RawSummaryRevenueRow {
  totalRevenue: string | null;
}

const VIETNAM_TIMEZONE = 'Asia/Ho_Chi_Minh';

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
   * @param timeFrame Khung thời gian gom nhóm doanh thu
   * @returns Danh sách kỳ thống kê và tổng doanh thu tương ứng
   * @throws CustomException (500) Khi truy vấn thống kê gặp lỗi hệ thống
   */
  async getRevenueStatistics(
    timeFrame: RevenueTimeFrame,
  ): Promise<ApiResponse<RevenueStatisticItem[]>> {
    try {
      // Ánh xạ timeFrame sang chuỗi định dạng TO_CHAR an toàn của PostgreSQL (chống SQL injection)
      const pgFormat =
        POSTGRES_PERIOD_FORMATS[timeFrame] ?? POSTGRES_PERIOD_FORMATS.month;
      const periodExpression = `TO_CHAR(booking.createdAt AT TIME ZONE '${VIETNAM_TIMEZONE}', '${pgFormat}')`;

      const rawData = await this.bookingRepository
        .createQueryBuilder('booking')
        .select('COALESCE(SUM(booking.totalAmount), 0)', 'totalRevenue')
        .addSelect(periodExpression, 'period')
        .where('booking.status = :status', { status: EBookingStatus.PAID })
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
      this.logger.error('Lỗi khi truy vấn thống kê doanh thu', error);
      throw new CustomException(
        HttpStatus.INTERNAL_SERVER_ERROR,
        'STATISTICS_ERROR',
        'Lỗi khi lấy thống kê doanh thu',
      );
    }
  }

  /**
   * Thống kê hiệu suất bán vé, doanh thu và tỷ lệ lấp đầy ghế của từng phim.
   * Tối ưu chống N+1 bằng cách nạp gom toàn bộ suất chiếu + phòng trong 1 truy vấn batch.
   *
   * @returns Danh sách hiệu suất các bộ phim sắp xếp giảm dần theo số vé bán ra
   * @throws CustomException (500) Khi truy vấn thống kê gặp lỗi hệ thống
   */
  async getMoviePerformance(): Promise<ApiResponse<MoviePerformanceItem[]>> {
    try {
      // Bước 1: Tổng hợp số vé bán ra và doanh thu theo từng phim (tuân thủ GROUP BY nghiêm ngặt của PostgreSQL)
      const moviesStats = await this.movieRepository
        .createQueryBuilder('movie')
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
        .addSelect(
          'COUNT(CASE WHEN booking.id IS NOT NULL THEN ticket.id END)',
          'ticketsSold',
        )
        .addSelect(
          'COALESCE(SUM(CASE WHEN booking.id IS NOT NULL THEN ticket.price ELSE 0 END), 0)',
          'revenue',
        )
        .groupBy('movie.id')
        .addGroupBy('movie.title')
        .addGroupBy('movie.posterUrl')
        .orderBy(
          'COUNT(CASE WHEN booking.id IS NOT NULL THEN ticket.id END)',
          'DESC',
        )
        .getRawMany<RawMoviePerformanceRow>();

      if (moviesStats.length === 0) {
        return new ApiResponse(
          true,
          'Lấy thống kê hiệu suất phim thành công',
          [],
        );
      }

      // Bước 2: Nạp gom toàn bộ suất chiếu và sức chứa phòng của danh sách phim trong 1 query để tránh N+1
      const movieIds = moviesStats.map((stat) => Number(stat.id));
      const showtimes = await this.showtimeRepository
        .createQueryBuilder('showtime')
        .leftJoinAndSelect('showtime.room', 'room')
        .where('showtime.movieId IN (:...movieIds)', { movieIds })
        .getMany();

      const capacityByMovieId = new Map<number, number>();
      for (const showtime of showtimes) {
        const roomCapacity = showtime.room?.totalSeats ?? 0;
        const currentCapacity = capacityByMovieId.get(showtime.movieId) ?? 0;
        capacityByMovieId.set(
          showtime.movieId,
          currentCapacity + roomCapacity,
        );
      }

      // Bước 3: Tính tỷ lệ lấp đầy (Occupancy Rate) và chuẩn hóa dữ liệu trả về
      const performanceData: MoviePerformanceItem[] = moviesStats.map(
        (stat) => {
          const movieId = Number(stat.id);
          const totalCapacity = capacityByMovieId.get(movieId) ?? 0;
          const ticketsSold = Number(stat.ticketsSold) || 0;
          const occupancyRate =
            totalCapacity > 0
              ? Math.round((ticketsSold / totalCapacity) * 100)
              : 0;

          return {
            id: movieId,
            title: stat.title,
            poster: stat.poster,
            ticketsSold,
            revenue: Number(stat.revenue) || 0,
            occupancyRate,
          };
        },
      );

      return new ApiResponse(
        true,
        'Lấy thống kê hiệu suất phim thành công',
        performanceData,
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
   * (tổng doanh thu, tổng vé đã bán, tổng rạp, tổng phim đang chiếu).
   *
   * @returns Đối tượng tổng hợp 4 chỉ số cốt lõi của hệ thống
   * @throws CustomException (500) Khi truy vấn thống kê gặp lỗi hệ thống
   */
  async getSummary(): Promise<ApiResponse<DashboardSummaryData>> {
    try {
      const revenueRow = await this.bookingRepository
        .createQueryBuilder('booking')
        .select('COALESCE(SUM(booking.totalAmount), 0)', 'totalRevenue')
        .where('booking.status = :status', { status: EBookingStatus.PAID })
        .getRawOne<RawSummaryRevenueRow>();

      const totalTickets = await this.ticketRepository.count({
        where: { booking: { status: EBookingStatus.PAID } },
        relations: ['booking'],
      });

      const totalCinemas = await this.cinemaRepository.count();

      // Chỉ lọc đúng giá trị hợp lệ của PostgreSQL ENUM movies_status_enum
      const activeMovies = await this.movieRepository.count({
        where: { status: In([EMovieStatus.NOW_SHOWING]) },
      });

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
