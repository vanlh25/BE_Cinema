import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { InjectRepository } from '@nestjs/typeorm';
import { randomUUID } from 'crypto';
import { In, LessThanOrEqual, Repository } from 'typeorm';
import { HOME_CACHE_KEY } from '../home/home.service';
import { Movie } from '../movie/entities/movie.entity';
import { EMovieStatus } from '../movie/enums/movie.enum';
import { RedisService } from '../redis/redis.service';
import { Showtime } from './entities/showtime.entity';
import { EShowtimeStatus } from './enums/EShowTimeStatus.enum';
import { vietnamToday } from './utils/vietnam-day';

const SYNC_LOCK_KEY = 'cron:sync-showtime-statuses';
const EXPIRE_SCREENING_LOCK_KEY = 'cron:cancel-expired-screenings';
const CRON_LOCK_TTL_SECONDS = 50;
const VIETNAM_TIMEZONE = 'Asia/Ho_Chi_Minh';

interface IRawMovieIdRow {
  movieId: string | number;
}

interface IRawMovieShowtimeStatsRow {
  movieId: string | number;
  totalCount: string;
  pendingCount: string | null;
}

@Injectable()
export class ShowtimeSchedulerService {
  private readonly logger = new Logger(ShowtimeSchedulerService.name);

  constructor(
    @InjectRepository(Showtime)
    private readonly showtimeRepository: Repository<Showtime>,
    @InjectRepository(Movie)
    private readonly movieRepository: Repository<Movie>,
    private readonly redisService: RedisService,
  ) {}

  /**
   * Chạy mỗi phút (có Redis distributed lock) đồng bộ trạng thái suất chiếu & phim theo thời gian thực.
   * Khử hoàn toàn N+1 bằng truy vấn batch DISTINCT movieId.
   */
  @Cron(CronExpression.EVERY_MINUTE)
  async syncShowtimeStatuses(): Promise<void> {
    const lockToken = randomUUID();
    const hasLock = await this.redisService.acquireLock(
      SYNC_LOCK_KEY,
      lockToken,
      CRON_LOCK_TTL_SECONDS,
    );
    if (!hasLock) {
      return;
    }

    const now = new Date();
    let didMutateHomeData = false;

    try {
      // Bước 1: SCHEDULED -> ACTIVE khi đã đến publicStartTime
      const toActivate = await this.showtimeRepository.find({
        where: {
          status: EShowtimeStatus.SCHEDULED,
          publicStartTime: LessThanOrEqual(now),
        },
        select: ['id'],
      });

      if (toActivate.length > 0) {
        await this.showtimeRepository.update(
          { id: In(toActivate.map((s) => s.id)) },
          { status: EShowtimeStatus.ACTIVE },
        );
        didMutateHomeData = true;
        this.logger.log(
          `[Scheduler] Activated ${toActivate.length} showtime(s)`,
        );
      }

      // Bước 2: ACTIVE -> COMPLETED khi đã qua roomReleaseTime
      const toComplete = await this.showtimeRepository.find({
        where: {
          status: EShowtimeStatus.ACTIVE,
          roomReleaseTime: LessThanOrEqual(now),
        },
        select: ['id'],
      });

      if (toComplete.length > 0) {
        await this.showtimeRepository.update(
          { id: In(toComplete.map((s) => s.id)) },
          { status: EShowtimeStatus.COMPLETED },
        );
        didMutateHomeData = true;
        this.logger.log(
          `[Scheduler] Completed ${toComplete.length} showtime(s)`,
        );
      }

      // Bước 3: COMING_SOON -> NOW_SHOWING bằng 1 truy vấn batch duy nhất (không N+1)
      // Chỉ tính phim đã tới ngày khởi chiếu, nếu không suất chiếu sớm sẽ biến phim thành đang chiếu
      const comingSoonMovies = await this.movieRepository
        .createQueryBuilder('movie')
        .select(['movie.id'])
        .where('movie.status = :comingSoon', {
          comingSoon: EMovieStatus.COMING_SOON,
        })
        .andWhere('movie.releaseDate <= :today', { today: vietnamToday() })
        .getMany();

      if (comingSoonMovies.length > 0) {
        const comingSoonIds = comingSoonMovies.map((m) => m.id);
        const startedRows = await this.showtimeRepository
          .createQueryBuilder('showtime')
          .select('DISTINCT showtime.movieId', 'movieId')
          .where('showtime.movieId IN (:...movieIds)', {
            movieIds: comingSoonIds,
          })
          .andWhere('showtime.status IN (:...statuses)', {
            statuses: [
              EShowtimeStatus.SCHEDULED,
              EShowtimeStatus.ACTIVE,
              EShowtimeStatus.COMPLETED,
            ],
          })
          .getRawMany<IRawMovieIdRow>();

        const movieIdsToActivate = startedRows.map((row) =>
          Number(row.movieId),
        );
        if (movieIdsToActivate.length > 0) {
          await this.movieRepository.update(
            { id: In(movieIdsToActivate) },
            { status: EMovieStatus.NOW_SHOWING },
          );
          didMutateHomeData = true;
          this.logger.log(
            `[Scheduler] Movies COMING_SOON -> NOW_SHOWING: [${movieIdsToActivate.join(', ')}]`,
          );
        }
      }

      if (didMutateHomeData) {
        await this.invalidateHomeCache();
      }
    } catch (error) {
      this.logger.error('[Scheduler] syncShowtimeStatuses failed', error);
    } finally {
      await this.redisService.releaseLock(SYNC_LOCK_KEY, lockToken);
    }
  }

  /**
   * Chạy lúc 00:05 mỗi ngày (có Redis distributed lock) hủy suất chiếu quá ngày screeningEndDate
   * và đóng các phim NOW_SHOWING không còn suất chiếu nào bằng 1 query aggregate batch (không N+1).
   */
  @Cron('5 0 * * *', { timeZone: VIETNAM_TIMEZONE })
  async cancelExpiredScreenings(): Promise<void> {
    const lockToken = randomUUID();
    const hasLock = await this.redisService.acquireLock(
      EXPIRE_SCREENING_LOCK_KEY,
      lockToken,
      CRON_LOCK_TTL_SECONDS,
    );
    if (!hasLock) {
      return;
    }

    const todayStr = vietnamToday();
    let didMutateHomeData = false;

    try {
      // Bước 1: Case A - Phim đã vượt quá screeningEndDate theo ngày Việt Nam
      const expiredMovies = await this.movieRepository
        .createQueryBuilder('movie')
        .select(['movie.id'])
        .where('movie.screeningEndDate IS NOT NULL')
        .andWhere('movie.screeningEndDate < :todayStr', { todayStr })
        .andWhere('movie.status != :stopped', { stopped: EMovieStatus.STOPPED })
        .getMany();

      if (expiredMovies.length > 0) {
        const expiredMovieIds = expiredMovies.map((m) => m.id);

        // QUY TẮC NGHIỆP VỤ: suất đã có khách đặt không bao giờ bị hủy tự động, quản lý phải xác nhận
        await this.showtimeRepository
          .createQueryBuilder()
          .update(Showtime)
          .set({ status: EShowtimeStatus.CANCELLED })
          .where('"movieId" IN (:...expiredMovieIds)', { expiredMovieIds })
          .andWhere('"status" = :scheduled', {
            scheduled: EShowtimeStatus.SCHEDULED,
          })
          .andWhere(
            `NOT EXISTS (SELECT 1 FROM "bookings" b WHERE b."showtimeId" = "showtimes"."id" AND b."status" IN ('PENDING', 'PAID'))`,
          )
          .execute();

        await this.movieRepository.update(
          { id: In(expiredMovieIds) },
          { status: EMovieStatus.STOPPED },
        );
        didMutateHomeData = true;
        this.logger.log(
          `[Scheduler] Stopped expired movies: [${expiredMovieIds.join(', ')}]`,
        );
      }

      // Bước 2: Case B - Phim NOW_SHOWING có suất chiếu nhưng không còn suất SCHEDULED/ACTIVE (1 query aggregate)
      const nowShowingMovies = await this.movieRepository.find({
        where: { status: EMovieStatus.NOW_SHOWING },
        select: ['id'],
      });

      if (nowShowingMovies.length > 0) {
        const nowShowingIds = nowShowingMovies.map((m) => m.id);
        const statsRows = await this.showtimeRepository
          .createQueryBuilder('showtime')
          .select('showtime.movieId', 'movieId')
          .addSelect('COUNT(showtime.id)', 'totalCount')
          .addSelect(
            `SUM(CASE WHEN showtime.status IN (:...activeStatuses) THEN 1 ELSE 0 END)`,
            'pendingCount',
          )
          .where('showtime.movieId IN (:...movieIds)', {
            movieIds: nowShowingIds,
          })
          .setParameter('activeStatuses', [
            EShowtimeStatus.SCHEDULED,
            EShowtimeStatus.ACTIVE,
          ])
          .groupBy('showtime.movieId')
          .getRawMany<IRawMovieShowtimeStatsRow>();

        const movieIdsToStop = statsRows
          .filter(
            (row) =>
              Number(row.totalCount) > 0 &&
              (Number(row.pendingCount) || 0) === 0,
          )
          .map((row) => Number(row.movieId));

        if (movieIdsToStop.length > 0) {
          await this.movieRepository.update(
            { id: In(movieIdsToStop) },
            { status: EMovieStatus.STOPPED },
          );
          didMutateHomeData = true;
          this.logger.log(
            `[Scheduler] Stopped movies with no remaining showtimes: [${movieIdsToStop.join(', ')}]`,
          );
        }
      }

      if (didMutateHomeData) {
        await this.invalidateHomeCache();
      }
    } catch (error) {
      this.logger.error('[Scheduler] cancelExpiredScreenings failed', error);
    } finally {
      await this.redisService.releaseLock(EXPIRE_SCREENING_LOCK_KEY, lockToken);
    }
  }

  private async invalidateHomeCache(): Promise<void> {
    try {
      await this.redisService.del(HOME_CACHE_KEY);
    } catch {
      // Bỏ qua nếu Redis tạm gián đoạn
    }
  }
}
