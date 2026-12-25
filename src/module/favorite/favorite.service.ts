import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Cron, CronExpression } from '@nestjs/schedule';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ApiResponse } from '../../core/dto/ApiResponse.dto';
import { PaginationQueryDto } from '../../core/dto/pagination-query.dto';
import { CustomException } from '../../core/exceptions/custom.exception';
import { Movie } from '../movie/entities/movie.entity';
import { EAgeRating, EMovieStatus } from '../movie/enums/movie.enum';
import { ENotificationType } from '../notification/enums/notification.enum';
import { FavoriteMovie } from './entities/favorite-movie.entity';

export interface IFavoriteMovieItem {
  id: number;
  title: string;
  posterUrl: string | null;
  genre: string;
  ageRating: EAgeRating;
  durationMinutes: number;
  releaseDate: Date | null;
  status: EMovieStatus;
}

// Phim đang mở bán: có suất chưa chiếu ở phòng và rạp đang hoạt động, phim chưa ngừng.
// Tên bảng ngoài là "m", dùng chung cho lúc thêm yêu thích và lúc báo mở bán
const IS_ON_SALE = `EXISTS (
  SELECT 1 FROM "showtimes" s
  JOIN "rooms" r ON r."id" = s."roomId" AND r."status" = 'ACTIVE'
  JOIN "cinemas" c ON c."id" = r."cinemaId" AND c."status" = 'ACTIVE'
  WHERE s."movieId" = m."id" AND s."status" = 'SCHEDULED' AND s."publicStartTime" > now()
) AND m."status" <> 'STOPPED'`;
const NOTIFY_BATCH_SIZE = 500;

@Injectable()
export class FavoriteService {
  private readonly logger = new Logger(FavoriteService.name);

  constructor(
    @InjectRepository(FavoriteMovie)
    private readonly favoriteRepository: Repository<FavoriteMovie>,
    @InjectRepository(Movie)
    private readonly movieRepository: Repository<Movie>,
    private readonly eventEmitter: EventEmitter2,
  ) {}

  async getFavorites(
    userId: number,
    { page, pageSize }: PaginationQueryDto,
  ): Promise<ApiResponse<IFavoriteMovieItem[]>> {
    const [rows, totalItems] = await this.favoriteRepository.findAndCount({
      where: { userId },
      relations: { movie: true },
      order: { createdAt: 'DESC', movieId: 'DESC' },
      skip: (page - 1) * pageSize,
      take: pageSize,
    });
    return new ApiResponse(
      true,
      'Lấy phim yêu thích thành công',
      rows.map(({ movie }) => ({
        id: movie.id,
        title: movie.title,
        posterUrl: movie.posterUrl ?? null,
        genre: movie.genre,
        ageRating: movie.ageRating,
        durationMinutes: movie.durationMinutes,
        releaseDate: movie.releaseDate ?? null,
        status: movie.status,
      })),
      {
        page,
        pageSize,
        totalItems,
        totalPages: Math.ceil(totalItems / pageSize),
      },
    );
  }

  /** Mã các phim đã thích, để trang danh sách phim tô đúng nút tim. */
  async getFavoriteIds(userId: number): Promise<ApiResponse<number[]>> {
    const rows = await this.favoriteRepository.find({
      where: { userId },
      select: ['movieId'],
    });
    return new ApiResponse(
      true,
      'Lấy phim yêu thích thành công',
      rows.map((row) => row.movieId),
    );
  }

  /**
   * Thêm phim vào danh sách yêu thích. Phim đang bán vé rồi thì không cần báo mở bán nữa.
   *
   * @throws CustomException (404) Khi phim không tồn tại
   */
  async addFavorite(
    userId: number,
    movieId: number,
  ): Promise<ApiResponse<null>> {
    if (!(await this.movieRepository.existsBy({ id: movieId }))) {
      throw new CustomException(
        HttpStatus.NOT_FOUND,
        'MOVIE_NOT_FOUND',
        'Không tìm thấy phim',
      );
    }
    await this.favoriteRepository.query(
      `INSERT INTO "favorite_movies" ("userId", "movieId", "notifiedAt")
       SELECT $1, m."id", CASE WHEN ${IS_ON_SALE} THEN now() END
       FROM "movies" m WHERE m."id" = $2
       ON CONFLICT DO NOTHING`,
      [userId, movieId],
    );
    return new ApiResponse(true, 'Đã thêm vào phim yêu thích', null);
  }

  async removeFavorite(
    userId: number,
    movieId: number,
  ): Promise<ApiResponse<null>> {
    await this.favoriteRepository.delete({ userId, movieId });
    return new ApiResponse(true, 'Đã bỏ khỏi phim yêu thích', null);
  }

  /**
   * Báo cho khách khi phim họ thích có suất chiếu đầu tiên.
   * Đánh dấu và lấy danh sách trong cùng một lệnh nên nhiều máy chủ chạy cùng lúc cũng chỉ báo một lần.
   */
  @Cron(CronExpression.EVERY_5_MINUTES)
  async notifyOnSale(): Promise<void> {
    const result: unknown = await this.favoriteRepository.query(
      `UPDATE "favorite_movies" f SET "notifiedAt" = now()
       FROM (
         SELECT w."userId", w."movieId", m."title"
         FROM "favorite_movies" w JOIN "movies" m ON m."id" = w."movieId"
         WHERE w."notifiedAt" IS NULL AND ${IS_ON_SALE}
         LIMIT $1 FOR UPDATE OF w SKIP LOCKED
       ) ready
       WHERE f."userId" = ready."userId" AND f."movieId" = ready."movieId"
       RETURNING f."userId", f."movieId", ready."title"`,
      [NOTIFY_BATCH_SIZE],
    );
    // TypeORM trả [các dòng, số dòng] với lệnh UPDATE
    const [rows] = result as [
      Array<{ userId: number; movieId: number; title: string }>,
      number,
    ];
    for (const { userId, movieId, title } of rows) {
      this.eventEmitter.emit('notification.create', {
        userId,
        subject: 'Phim bạn thích đã mở bán',
        content: `"${title}" đã có lịch chiếu. Chọn suất và đặt ghế đẹp ngay nhé.`,
        type: ENotificationType.SYSTEM,
        link: `/movies/${movieId}`,
      });
    }
    if (rows.length > 0) {
      this.logger.log(`Đã báo mở bán cho ${rows.length} lượt yêu thích`);
    }
  }
}
