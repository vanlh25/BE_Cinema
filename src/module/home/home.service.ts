import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import {
  Between,
  In,
  IsNull,
  LessThanOrEqual,
  MoreThanOrEqual,
  Not,
  Repository,
} from 'typeorm';
import { ApiResponse } from '../../core/dto/ApiResponse.dto';
import { Cinema } from '../cinema/entities/cinema.entity';
import { ECinemaStatus, ERoomStatus } from '../cinema/enums/cinema.enum';
import { Movie } from '../movie/entities/movie.entity';
import { EAgeRating, EMovieStatus } from '../movie/enums/movie.enum';
import { Promotion } from '../promotion/entities/promotion.entity';
import { EDiscountType } from '../promotion/enums/promotion.enum';
import { RedisService } from '../redis/redis.service';
import { Showtime } from '../showtime/entities/showtime.entity';
import { EShowtimeStatus } from '../showtime/enums/EShowTimeStatus.enum';

export const HOME_CACHE_KEY = 'cache:home:data';
const HOME_CACHE_TTL_SECONDS = 60;
// Lấy dư để còn đủ mã hiển thị sau khi loại các mã đã hết lượt
const HOME_PROMOTION_CANDIDATES = 20;
const HOME_PROMOTION_LIMIT = 4;
const BEST_SELLER_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
const VIETNAM_TIMEZONE = 'Asia/Ho_Chi_Minh';
const VIETNAM_OFFSET = '+07:00';

export interface IHomeMovieItem {
  id: number;
  title: string;
  genre: string;
  ageRating: EAgeRating;
  durationMinutes: number;
  director: string;
  cast: string;
  posterUrl: string;
  trailerUrl: string;
  releaseDate: Date;
  description: string;
  language: string;
  ageLimit: number;
  status: EMovieStatus;
}

export interface IHomeShowtimeItem {
  id: number;
  publicStartTime: Date;
  format: string;
  isEarlyScreening: boolean;
  status: EShowtimeStatus;
  movie: { id: number; title: string } | null;
  room: {
    id: number;
    name: string;
    cinema: { id: number; name: string } | null;
  } | null;
}

export interface IHomePromotionItem {
  id: number;
  code: string;
  description: string;
  discountType: EDiscountType;
  discountValue: number;
  startDate: Date;
  endDate: Date;
  movie: { id: number; title: string } | null;
}

export interface IHomePageData {
  nowShowing: IHomeMovieItem[];
  comingSoon: IHomeMovieItem[];
  stats: {
    totalCinemas: number;
    todayShowtimes: number;
    totalNowShowing: number;
    totalComingSoon: number;
  };
  upcomingShowtimes: IHomeShowtimeItem[];
  activePromotions: IHomePromotionItem[];
  audiencePick: IHomeMovieItem | null;
  // Phim nổi bật được chọn theo số vé bán trong 7 ngày, hay chỉ là phim mới nhất vì chưa bán được vé
  isBestSeller: boolean;
}

@Injectable()
export class HomeService {
  private readonly logger = new Logger(HomeService.name);

  constructor(
    @InjectRepository(Movie)
    private readonly movieRepository: Repository<Movie>,
    @InjectRepository(Cinema)
    private readonly cinemaRepository: Repository<Cinema>,
    @InjectRepository(Showtime)
    private readonly showtimeRepository: Repository<Showtime>,
    @InjectRepository(Promotion)
    private readonly promotionRepository: Repository<Promotion>,
    private readonly redisService: RedisService,
  ) {}

  /**
   * Tổng hợp dữ liệu trang chủ theo múi giờ Việt Nam, thực thi truy vấn song song
   * và lưu cache Redis TTL 60 giây (tự động xóa khi Admin cập nhật dữ liệu gốc).
   */
  async getHomePageData(): Promise<ApiResponse<IHomePageData>> {
    // Bước 1: Đọc dữ liệu từ Redis cache; nếu Redis tạm gián đoạn vẫn fallback đọc PostgreSQL bình thường
    let isCacheAvailable = true;
    try {
      const cachedRaw = await this.redisService.get(HOME_CACHE_KEY);
      if (cachedRaw) {
        const cachedData = JSON.parse(cachedRaw) as IHomePageData;
        return new ApiResponse(
          true,
          'Lấy dữ liệu trang chủ thành công',
          cachedData,
        );
      }
    } catch (error) {
      isCacheAvailable = false;
      this.logger.warn(
        `Không thể đọc cache trang chủ từ Redis, chuyển sang đọc PostgreSQL: ${error instanceof Error ? error.message : String(error)}`,
      );
    }

    // Bước 2: Tính mốc đầu ngày và cuối ngày hiện tại theo múi giờ Việt Nam (UTC+7)
    const now = new Date();
    const todayDateStr = new Intl.DateTimeFormat('en-CA', {
      timeZone: VIETNAM_TIMEZONE,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(now);
    const todayStart = new Date(
      `${todayDateStr}T00:00:00.000${VIETNAM_OFFSET}`,
    );
    const todayEnd = new Date(`${todayDateStr}T23:59:59.999${VIETNAM_OFFSET}`);
    const todayDateOnly = new Date(`${todayDateStr}T00:00:00.000Z`);

    // Bước 3: Chạy song song toàn bộ truy vấn bằng Promise.all và lấy tổng count thực tế cho phim đang/sắp chiếu
    const [
      [nowShowing, totalNowShowing],
      [comingSoon, totalComingSoon],
      totalCinemas,
      todayShowtimes,
      upcomingShowtimes,
      activePromotions,
      bestSeller,
    ] = await Promise.all([
      this.movieRepository.findAndCount({
        where: { status: EMovieStatus.NOW_SHOWING },
        order: { releaseDate: 'DESC', id: 'DESC' },
        take: 8,
      }),
      this.movieRepository.findAndCount({
        where: { status: EMovieStatus.COMING_SOON },
        order: { releaseDate: 'ASC', id: 'DESC' },
        take: 8,
      }),
      this.cinemaRepository.count({
        where: { status: ECinemaStatus.ACTIVE },
      }),
      this.showtimeRepository.count({
        where: {
          publicStartTime: Between(todayStart, todayEnd),
          status: In([EShowtimeStatus.SCHEDULED, EShowtimeStatus.ACTIVE]),
        },
      }),
      this.showtimeRepository.find({
        where: {
          publicStartTime: Between(now, todayEnd),
          status: EShowtimeStatus.SCHEDULED,
          // Không mời khách đặt suất của rạp, phòng đang ngưng hoặc phim đã ngừng
          room: {
            status: ERoomStatus.ACTIVE,
            cinema: { status: ECinemaStatus.ACTIVE },
          },
          movie: { status: Not(EMovieStatus.STOPPED) },
        },
        relations: ['movie', 'room', 'room.cinema'],
        order: { publicStartTime: 'ASC' },
        take: 5,
      }),
      this.promotionRepository.find({
        where: {
          isActive: true,
          ownerUserId: IsNull(),
          startDate: LessThanOrEqual(todayDateOnly),
          endDate: MoreThanOrEqual(todayDateOnly),
        },
        relations: ['movie'],
        order: { endDate: 'ASC' },
        take: HOME_PROMOTION_CANDIDATES,
      }),
      this.findBestSeller(now),
    ]);

    const formatMovie = (movie: Movie): IHomeMovieItem => ({
      id: movie.id,
      title: movie.title,
      genre: movie.genre,
      ageRating: movie.ageRating,
      durationMinutes: movie.durationMinutes,
      director: movie.director,
      cast: movie.cast,
      posterUrl: movie.posterUrl,
      trailerUrl: movie.trailerUrl,
      releaseDate: movie.releaseDate,
      description: movie.description,
      language: movie.language,
      ageLimit: movie.ageLimit,
      status: movie.status,
    });

    const formatShowtime = (showtime: Showtime): IHomeShowtimeItem => ({
      id: showtime.id,
      publicStartTime: showtime.publicStartTime,
      format: showtime.format,
      isEarlyScreening: showtime.isEarlyScreening,
      status: showtime.status,
      movie: showtime.movie
        ? { id: showtime.movie.id, title: showtime.movie.title }
        : null,
      room: showtime.room
        ? {
            id: showtime.room.id,
            name: showtime.room.name,
            cinema: showtime.room.cinema
              ? {
                  id: showtime.room.cinema.id,
                  name: showtime.room.cinema.name,
                }
              : null,
          }
        : null,
    });

    const formatPromotion = (promo: Promotion): IHomePromotionItem => ({
      id: promo.id,
      code: promo.code,
      description: promo.description,
      discountType: promo.discountType,
      discountValue: promo.discountValue,
      startDate: promo.startDate,
      endDate: promo.endDate,
      movie: promo.movie
        ? { id: promo.movie.id, title: promo.movie.title }
        : null,
    });

    const featured = bestSeller ?? nowShowing[0] ?? null;

    const data: IHomePageData = {
      nowShowing: nowShowing.map(formatMovie),
      comingSoon: comingSoon.map(formatMovie),
      stats: {
        totalCinemas,
        todayShowtimes,
        totalNowShowing,
        totalComingSoon,
      },
      upcomingShowtimes: upcomingShowtimes.map(formatShowtime),
      activePromotions: activePromotions
        .filter(
          (promo) =>
            promo.maxUsage === null || promo.usedCount < promo.maxUsage,
        )
        .slice(0, HOME_PROMOTION_LIMIT)
        .map(formatPromotion),
      audiencePick: featured ? formatMovie(featured) : null,
      isBestSeller: bestSeller !== null,
    };

    // Bước 4: Ghi cache Redis TTL 60 giây (vừa đọc lỗi thì bỏ qua để khách không phải chờ thêm một lượt)
    if (!isCacheAvailable) {
      return new ApiResponse(true, 'Lấy dữ liệu trang chủ thành công', data);
    }
    try {
      await this.redisService.set(
        HOME_CACHE_KEY,
        JSON.stringify(data),
        HOME_CACHE_TTL_SECONDS,
      );
    } catch (error) {
      this.logger.warn(
        `Không thể lưu cache trang chủ vào Redis: ${error instanceof Error ? error.message : String(error)}`,
      );
    }

    return new ApiResponse(true, 'Lấy dữ liệu trang chủ thành công', data);
  }

  /** Phim đang chiếu bán được nhiều vé nhất 7 ngày qua; null khi chưa bán được vé nào. */
  private findBestSeller(now: Date): Promise<Movie | null> {
    return this.movieRepository
      .createQueryBuilder('movie')
      .where('movie.status = :nowShowing', {
        nowShowing: EMovieStatus.NOW_SHOWING,
      })
      .andWhere(
        `movie.id = (
          SELECT s."movieId" FROM "tickets" t
          JOIN "showtimes" s ON s."id" = t."showtimeId"
          JOIN "movies" m ON m."id" = s."movieId" AND m."status" = :nowShowing
          WHERE t."status" <> 'CANCELLED' AND t."createdAt" >= :since
          GROUP BY s."movieId" ORDER BY COUNT(*) DESC, s."movieId" DESC LIMIT 1
        )`,
        { since: new Date(now.getTime() - BEST_SELLER_WINDOW_MS) },
      )
      .getOne();
  }
}
