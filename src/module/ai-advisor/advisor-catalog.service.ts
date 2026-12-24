import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Between, In, Repository } from 'typeorm';
import { ECinemaStatus, ERoomStatus } from '../cinema/enums/cinema.enum';
import { Movie } from '../movie/entities/movie.entity';
import { EMovieStatus } from '../movie/enums/movie.enum';
import { RedisService } from '../redis/redis.service';
import { Showtime } from '../showtime/entities/showtime.entity';
import { EShowtimeStatus } from '../showtime/enums/EShowTimeStatus.enum';
import {
  CATALOG_CACHE_KEY,
  CATALOG_CACHE_TTL_SECONDS,
  CATALOG_MAX_MOVIES,
  CATALOG_MAX_SHOWTIMES,
  CATALOG_SHOWTIME_DAYS,
  DAY_SECONDS,
  DESCRIPTION_MAX_LENGTH,
} from './ai-advisor.constants';

export interface ICatalogMovie {
  id: number;
  title: string;
  status: EMovieStatus;
  genre: string;
  durationMinutes: number;
  ageLimit: number | null;
  language: string | null;
  director: string | null;
  cast: string | null;
  releaseDate: string | null;
  posterUrl: string | null;
  summary: string;
}

export interface ICatalogShowtime {
  id: number;
  movieId: number;
  startTime: string;
  format: string;
  cinemaName: string;
}

export interface IAdvisorCatalog {
  movies: ICatalogMovie[];
  showtimes: ICatalogShowtime[];
}

/** Đọc phim và lịch chiếu thật để làm ngữ cảnh cho trợ lý, tránh model tự bịa. */
@Injectable()
export class AdvisorCatalogService {
  private readonly logger = new Logger(AdvisorCatalogService.name);

  constructor(
    @InjectRepository(Movie)
    private readonly movieRepository: Repository<Movie>,
    @InjectRepository(Showtime)
    private readonly showtimeRepository: Repository<Showtime>,
    private readonly redisService: RedisService,
  ) {}

  /**
   * Lấy danh mục phim đang/sắp chiếu kèm suất chiếu còn mở bán trong vài ngày tới.
   *
   * @returns Danh mục đã rút gọn, ưu tiên đọc từ cache Redis
   */
  async getCatalog(): Promise<IAdvisorCatalog> {
    // Redis lỗi thì vẫn đọc thẳng PostgreSQL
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
    const movies = await this.movieRepository.find({
      where: {
        status: In([EMovieStatus.NOW_SHOWING, EMovieStatus.COMING_SOON]),
      },
      // NOW_SHOWING khai báo trước trong enum PostgreSQL nên được xếp trước khi bị cắt theo giới hạn
      order: { status: 'ASC', releaseDate: 'DESC', id: 'ASC' },
      take: CATALOG_MAX_MOVIES,
    });

    const now = new Date();
    const until = new Date(
      now.getTime() + CATALOG_SHOWTIME_DAYS * DAY_SECONDS * 1000,
    );
    const movieIds = movies.map((movie) => movie.id);

    const showtimes = movieIds.length
      ? await this.showtimeRepository.find({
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
      : [];

    return {
      movies: movies.map((movie) => ({
        id: movie.id,
        title: movie.title,
        status: movie.status,
        genre: movie.genre,
        durationMinutes: movie.durationMinutes,
        ageLimit: movie.ageLimit ?? null,
        language: movie.language ?? null,
        director: movie.director ?? null,
        cast: movie.cast ?? null,
        releaseDate: movie.releaseDate ? String(movie.releaseDate) : null,
        posterUrl: movie.posterUrl ?? null,
        summary: (movie.description ?? '').slice(0, DESCRIPTION_MAX_LENGTH),
      })),
      showtimes: showtimes.map((showtime) => ({
        id: showtime.id,
        movieId: showtime.movieId,
        startTime: showtime.publicStartTime.toISOString(),
        format: showtime.format,
        cinemaName: showtime.room.cinema.name,
      })),
    };
  }
}
