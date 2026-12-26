import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import {
  Between,
  DataSource,
  In,
  IsNull,
  LessThanOrEqual,
  MoreThanOrEqual,
  Repository,
} from 'typeorm';
import { Cinema } from '../cinema/entities/cinema.entity';
import { ECinemaStatus, ERoomStatus } from '../cinema/enums/cinema.enum';
import { ConcessionProduct } from '../concession/entities/concession-product.entity';
import { Movie } from '../movie/entities/movie.entity';
import { EAgeRating, EMovieStatus } from '../movie/enums/movie.enum';
import { Holiday } from '../pricing/entities/holiday.entity';
import { PricingService } from '../pricing/pricing.service';
import { Promotion } from '../promotion/entities/promotion.entity';
import { EDiscountType } from '../promotion/enums/promotion.enum';
import { RedisService } from '../redis/redis.service';
import { loadMovieRatings, NO_RATING } from '../review/utils/movie-rating';
import { Showtime } from '../showtime/entities/showtime.entity';
import { EShowtimeStatus } from '../showtime/enums/EShowTimeStatus.enum';
import { ShowtimeAvailabilityService } from '../showtime/showtime-availability.service';
import { toDateOnly, vietnamToday } from '../showtime/utils/vietnam-day';
import {
  CATALOG_CACHE_KEY,
  CATALOG_CACHE_TTL_SECONDS,
  CATALOG_HOLIDAY_DAYS,
  CATALOG_MAX_MOVIES,
  CATALOG_MAX_SHOWTIMES,
  CATALOG_SHOWTIME_DAYS,
  DAY_SECONDS,
  DESCRIPTION_MAX_LENGTH,
} from './ai-advisor.constants';

export interface ICatalogCinema {
  id: number;
  name: string;
  city: string | null;
  address: string;
  phone: string | null;
  email: string | null;
}

export interface ICatalogMovie {
  id: number;
  title: string;
  status: EMovieStatus;
  genre: string;
  durationMinutes: number;
  ageRating: EAgeRating;
  ageLimit: number | null;
  language: string | null;
  director: string | null;
  cast: string | null;
  releaseDate: string | null;
  posterUrl: string | null;
  ratingAverage: number | null;
  ratingCount: number;
  summary: string;
}

export interface ICatalogShowtime {
  id: number;
  movieId: number;
  cinemaId: number;
  startTime: string;
  format: string;
  cinemaName: string;
  price: number | null;
  maxPrice: number | null;
  seatsLeft: number;
}

export interface ICatalogPricing {
  basePrices: Array<{ roomType: string; dayType: string; price: number }>;
  surcharges: {
    vipSeat: number;
    coupleSeat: number;
    format3d: number;
    holiday: number;
  };
  discounts: {
    student: number;
    child: number;
  };
  timeSlots: Array<{ startTime: string; amount: number }>;
  upcomingHolidays: Array<{ date: string; name: string }>;
}

export interface ICatalogPromotion {
  code: string;
  description: string | null;
  discountType: EDiscountType;
  discountValue: number;
  minOrderAmount: number | null;
  maxDiscountAmount: number | null;
  weekdays: number[] | null;
  cinemaIds: number[] | null;
  movieId: number | null;
  endDate: string;
}

export interface ICatalogConcession {
  name: string;
  description: string | null;
  price: number;
}

export interface IAdvisorCatalog {
  cinemas: ICatalogCinema[];
  movies: ICatalogMovie[];
  showtimes: ICatalogShowtime[];
  pricing: ICatalogPricing | null;
  promotions: ICatalogPromotion[];
  concessions: ICatalogConcession[];
}

/** Đọc dữ liệu thật toàn hệ thống (phim, rạp, lịch chiếu, ghế trống, giá vé, ưu đãi, bắp nước, đánh giá) để làm ngữ cảnh cho trợ lý. */
@Injectable()
export class AdvisorCatalogService {
  private readonly logger = new Logger(AdvisorCatalogService.name);

  constructor(
    @InjectRepository(Movie)
    private readonly movieRepository: Repository<Movie>,
    @InjectRepository(Showtime)
    private readonly showtimeRepository: Repository<Showtime>,
    @InjectRepository(Cinema)
    private readonly cinemaRepository: Repository<Cinema>,
    @InjectRepository(Promotion)
    private readonly promotionRepository: Repository<Promotion>,
    @InjectRepository(ConcessionProduct)
    private readonly concessionRepository: Repository<ConcessionProduct>,
    @InjectDataSource()
    private readonly dataSource: DataSource,
    private readonly availabilityService: ShowtimeAvailabilityService,
    private readonly pricingService: PricingService,
    private readonly redisService: RedisService,
  ) {}

  /**
   * Lấy toàn bộ danh mục công khai hiện có của rạp, ưu tiên đọc từ cache Redis.
   *
   * @returns Danh mục đã rút gọn để ghép vào system prompt
   */
  async getCatalog(): Promise<IAdvisorCatalog> {
    try {
      const cached = await this.redisService.get(CATALOG_CACHE_KEY);
      if (cached) {
        return JSON.parse(cached) as IAdvisorCatalog;
      }
    } catch {
      this.logger.warn('Không đọc được cache danh mục trợ lý phim');
    }

    const catalog = await this.loadCatalog();

    try {
      await this.redisService.set(
        CATALOG_CACHE_KEY,
        JSON.stringify(catalog),
        CATALOG_CACHE_TTL_SECONDS,
      );
    } catch {
      this.logger.warn('Không ghi được cache danh mục trợ lý phim');
    }

    return catalog;
  }

  private async loadCatalog(): Promise<IAdvisorCatalog> {
    const now = new Date();
    const until = new Date(
      now.getTime() + CATALOG_SHOWTIME_DAYS * DAY_SECONDS * 1000,
    );
    const todayStr = vietnamToday();
    const todayDate = new Date(`${todayStr}T00:00:00.000Z`);
    const holidayUntilStr = toDateOnly(
      new Date(todayDate.getTime() + CATALOG_HOLIDAY_DAYS * DAY_SECONDS * 1000),
    );

    const [movies, cinemas, promotions, concessions, pricing] =
      await Promise.all([
        this.movieRepository.find({
          where: {
            status: In([EMovieStatus.NOW_SHOWING, EMovieStatus.COMING_SOON]),
          },
          // NOW_SHOWING khai báo trước trong enum PostgreSQL nên được xếp trước khi bị cắt theo giới hạn
          order: { status: 'ASC', releaseDate: 'DESC', id: 'ASC' },
          take: CATALOG_MAX_MOVIES,
        }),
        this.cinemaRepository.find({
          where: { status: ECinemaStatus.ACTIVE },
          order: { name: 'ASC', id: 'ASC' },
        }),
        this.promotionRepository.find({
          where: {
            isActive: true,
            // SECURITY: chỉ lấy mã công khai, tuyệt đối không lộ mã sinh nhật riêng của khách
            ownerUserId: IsNull(),
            startDate: LessThanOrEqual(todayDate),
            endDate: MoreThanOrEqual(todayDate),
          },
          order: { endDate: 'ASC', id: 'ASC' },
        }),
        this.concessionRepository.find({
          where: { isActive: true },
          order: { price: 'ASC', id: 'ASC' },
        }),
        this.loadPricing(todayStr, holidayUntilStr),
      ]);

    const movieIds = movies.map((movie) => movie.id);
    const [ratings, rawShowtimes] = await Promise.all([
      loadMovieRatings(this.dataSource.manager, movieIds),
      movieIds.length
        ? this.showtimeRepository.find({
            where: {
              movieId: In(movieIds),
              publicStartTime: Between(now, until),
              status: In([EShowtimeStatus.SCHEDULED, EShowtimeStatus.ACTIVE]),
              // Rạp hoặc phòng đang bảo trì thì không đặt được nên không gợi ý
              room: {
                status: ERoomStatus.ACTIVE,
                cinema: { status: ECinemaStatus.ACTIVE },
              },
            },
            relations: { room: { cinema: true } },
            order: { publicStartTime: 'ASC' },
            take: CATALOG_MAX_SHOWTIMES,
          })
        : Promise.resolve([]),
    ]);

    const showtimes = await this.availabilityService.attach(rawShowtimes);

    return {
      cinemas: cinemas.map((cinema) => ({
        id: cinema.id,
        name: cinema.name,
        city: cinema.city ?? null,
        address: cinema.address,
        phone: cinema.phone ?? null,
        email: cinema.email ?? null,
      })),
      movies: movies.map((movie) => {
        const rating = ratings.get(movie.id) ?? NO_RATING;
        return {
          id: movie.id,
          title: movie.title,
          status: movie.status,
          genre: movie.genre,
          durationMinutes: movie.durationMinutes,
          ageRating: movie.ageRating,
          ageLimit: movie.ageLimit ?? null,
          language: movie.language ?? null,
          director: movie.director ?? null,
          cast: movie.cast ?? null,
          releaseDate: movie.releaseDate ? String(movie.releaseDate) : null,
          posterUrl: movie.posterUrl ?? null,
          ratingAverage: rating.ratingAverage,
          ratingCount: rating.ratingCount,
          summary: (movie.description ?? '').slice(0, DESCRIPTION_MAX_LENGTH),
        };
      }),
      showtimes: showtimes.map((showtime) => ({
        id: showtime.id,
        movieId: showtime.movieId,
        cinemaId: showtime.room.cinemaId,
        startTime: showtime.publicStartTime.toISOString(),
        format: showtime.format,
        cinemaName: showtime.room.cinema.name,
        price: showtime.price,
        maxPrice: showtime.maxPrice,
        seatsLeft: showtime.seatsLeft,
      })),
      pricing,
      promotions: promotions
        .filter(
          (promo) =>
            promo.maxUsage === null || promo.usedCount < promo.maxUsage,
        )
        .map((promo) => ({
          code: promo.code,
          description: promo.description ?? null,
          discountType: promo.discountType,
          discountValue: promo.discountValue,
          minOrderAmount: promo.minOrderAmount,
          maxDiscountAmount: promo.maxDiscountAmount,
          weekdays: promo.weekdays,
          cinemaIds: promo.cinemaIds,
          movieId: promo.movieId ?? null,
          endDate: String(promo.endDate).slice(0, 10),
        })),
      concessions: concessions.map((item) => ({
        name: item.name,
        description: item.description,
        price: item.price,
      })),
    };
  }

  private async loadPricing(
    todayStr: string,
    holidayUntilStr: string,
  ): Promise<ICatalogPricing | null> {
    try {
      const [rules, holidays] = await Promise.all([
        this.pricingService.loadRules(),
        this.dataSource.getRepository(Holiday).find({
          where: { date: Between(todayStr, holidayUntilStr) },
          order: { date: 'ASC' },
        }),
      ]);
      return {
        basePrices: rules.prices.map((item) => ({
          roomType: item.roomType,
          dayType: item.dayType,
          price: item.price,
        })),
        surcharges: {
          vipSeat: rules.settings.vipSeatSurcharge,
          coupleSeat: rules.settings.coupleSeatSurcharge,
          format3d: rules.settings.format3dSurcharge,
          holiday: rules.settings.holidaySurcharge,
        },
        discounts: {
          student: rules.settings.studentDiscount,
          child: rules.settings.childDiscount,
        },
        timeSlots: [...rules.timeSlots]
          .sort((a, b) => a.startTime.localeCompare(b.startTime))
          .map((slot) => ({ startTime: slot.startTime, amount: slot.amount })),
        upcomingHolidays: holidays.map((h) => ({ date: h.date, name: h.name })),
      };
    } catch (error) {
      this.logger.warn(
        `Không nạp được bảng giá cho trợ lý phim: ${error instanceof Error ? error.message : String(error)}`,
      );
      return null;
    }
  }
}
