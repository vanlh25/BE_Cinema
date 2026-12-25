import { HttpStatus, Injectable } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { ApiResponse } from '../../core/dto/ApiResponse.dto';
import { CustomException } from '../../core/exceptions/custom.exception';
import { CloudinaryService } from '../cloudinary/cloudinary.service';
import { HOME_CACHE_KEY } from '../home/home.service';
import { Promotion } from '../promotion/entities/promotion.entity';
import { RedisService } from '../redis/redis.service';
import {
  IMovieRating,
  loadMovieRatings,
  NO_RATING,
} from '../review/utils/movie-rating';
import { Showtime } from '../showtime/entities/showtime.entity';
import {
  IAffectedShowtime,
  ShowtimeImpactService,
} from '../showtime/showtime-impact.service';
import { startOfVietnamDay, toDateOnly } from '../showtime/utils/vietnam-day';
import {
  CreateMovieRequestDto,
  GetMoviesQueryDto,
  UpdateMovieRequestDto,
} from './dto/movie.dto';
import { Movie } from './entities/movie.entity';
import { EAgeRating, EMovieStatus } from './enums/movie.enum';
import { MIN_AGE_BY_RATING, MOVIE_GENRES } from './movie.constants';

export interface IMovieListItemResponse extends IMovieRating {
  id: number;
  name: string;
  imageUrl: string;
  posterUrl: string;
  releaseDate: Date;
  screeningEndDate: Date | null;
  genre: string;
  genres: string[];
  director: string;
  cast: string;
  language: string;
  ageLimit: number;
  ageRating: EAgeRating;
  durationMinutes: number;
  description: string;
  trailerUrl: string;
  status: EMovieStatus;
}

const VIETNAM_OFFSET = '+07:00';

const ALLOWED_MOVIE_SORT_COLUMNS: Record<string, string> = {
  id: 'movie.id',
  title: 'movie.title',
  name: 'movie.title',
  releaseDate: 'movie.releaseDate',
  durationMinutes: 'movie.durationMinutes',
  duration: 'movie.durationMinutes',
  createdAt: 'movie.createdAt',
};

@Injectable()
export class MovieService {
  constructor(
    @InjectRepository(Movie)
    private readonly movieRepository: Repository<Movie>,
    @InjectRepository(Showtime)
    private readonly showtimeRepository: Repository<Showtime>,
    @InjectRepository(Promotion)
    private readonly promotionRepository: Repository<Promotion>,
    private readonly cloudinaryService: CloudinaryService,
    private readonly redisService: RedisService,
    @InjectDataSource()
    private readonly dataSource: DataSource,
    private readonly impactService: ShowtimeImpactService,
  ) {}

  async createMovie(
    request: CreateMovieRequestDto,
    poster?: Express.Multer.File,
  ): Promise<ApiResponse<Movie>> {
    this.assertDateOrder(request.releaseDate, request.screeningEndDate);
    const posterUrl = await this.resolvePosterUrl(request, poster);

    const newMovie = this.movieRepository.create({
      title: request.name.trim(),
      description: request.description,
      status: request.status ?? EMovieStatus.COMING_SOON,
      posterUrl,
      trailerUrl: request.trailerUrl,
      durationMinutes: request.duration,
      releaseDate: request.releaseDate,
      screeningEndDate: request.screeningEndDate ?? null,
      genres: request.genres,
      genre: request.genres.join(', '),
      director: request.director,
      cast: request.actors ? request.actors.join(', ') : '',
      language: request.language,
      ageRating: request.ageRating ?? EAgeRating.P,
      ageLimit: MIN_AGE_BY_RATING[request.ageRating ?? EAgeRating.P],
    });

    const savedMovie = await this.movieRepository.save(newMovie);
    await this.invalidateHomeCache();
    return new ApiResponse(true, 'Tạo phim mới thành công', savedMovie);
  }

  async updateMovie(
    id: number,
    request: UpdateMovieRequestDto,
    poster?: Express.Multer.File,
  ): Promise<ApiResponse<Movie>> {
    const movie = await this.movieRepository.findOne({ where: { id } });
    if (!movie) {
      throw new CustomException(
        HttpStatus.NOT_FOUND,
        'MOVIE_NOT_FOUND',
        'Không tìm thấy phim',
      );
    }

    this.assertDateOrder(
      request.releaseDate ?? movie.releaseDate,
      request.screeningEndDate === undefined
        ? movie.screeningEndDate
        : request.screeningEndDate,
    );

    // Hỏi lại quản lý trước khi tải ảnh lên, tránh tải thừa khi chưa được xác nhận
    const affected = await this.findShowtimesToCancel(movie, request);
    this.impactService.assertCancelConfirmed(affected, request.isConfirmed);

    const posterUrl = await this.resolvePosterUrl(
      request,
      poster,
      movie.posterUrl,
    );

    const isDurationChanged =
      request.duration !== undefined &&
      request.duration !== movie.durationMinutes;
    if (request.name !== undefined) movie.title = request.name.trim();
    if (request.description !== undefined)
      movie.description = request.description;
    if (request.status !== undefined) movie.status = request.status;
    if (posterUrl !== undefined) movie.posterUrl = posterUrl;
    if (request.trailerUrl !== undefined) movie.trailerUrl = request.trailerUrl;
    if (request.duration !== undefined)
      movie.durationMinutes = request.duration;
    if (request.releaseDate !== undefined) {
      movie.releaseDate = request.releaseDate;
    }
    if (request.screeningEndDate !== undefined) {
      movie.screeningEndDate = request.screeningEndDate;
    }
    if (request.genres !== undefined) {
      movie.genres = request.genres;
      movie.genre = request.genres.join(', ');
    }
    if (request.director !== undefined) movie.director = request.director;
    if (request.actors !== undefined) movie.cast = request.actors.join(', ');
    if (request.language !== undefined) movie.language = request.language;
    if (request.ageRating !== undefined) {
      movie.ageRating = request.ageRating;
      movie.ageLimit = MIN_AGE_BY_RATING[request.ageRating];
    }

    const updatedMovie = await this.dataSource.transaction(async (manager) => {
      const saved = await manager.save(Movie, movie);
      await this.impactService.cancelInTransaction(manager, affected);
      if (isDurationChanged) {
        await this.impactService.applyDuration(
          manager,
          movie.id,
          movie.durationMinutes,
        );
      }
      if (request.releaseDate) {
        await this.impactService.refreshEarlyFlags(
          manager,
          movie.id,
          startOfVietnamDay(request.releaseDate),
        );
      }
      return saved;
    });
    this.impactService.announceCancelled(affected);
    await this.invalidateHomeCache();
    return new ApiResponse(true, 'Cập nhật phim thành công', updatedMovie);
  }

  async deleteMovie(id: number): Promise<ApiResponse<null>> {
    const movie = await this.movieRepository.findOne({ where: { id } });
    if (!movie) {
      throw new CustomException(
        HttpStatus.NOT_FOUND,
        'MOVIE_NOT_FOUND',
        'Không tìm thấy phim',
      );
    }

    // Kiểm tra khóa ngoại trước khi xóa để trả thông điệp nghiệp vụ rõ ràng thay vì 500 PG
    const [showtimeCount, promotionCount] = await Promise.all([
      this.showtimeRepository.count({ where: { movieId: id } }),
      this.promotionRepository.count({ where: { movieId: id } }),
    ]);

    if (showtimeCount > 0 || promotionCount > 0) {
      throw new CustomException(
        HttpStatus.CONFLICT,
        'MOVIE_IN_USE',
        'Không thể xóa phim đang có suất chiếu hoặc chương trình khuyến mãi gắn liền',
      );
    }

    await this.movieRepository.remove(movie);
    await this.invalidateHomeCache();
    return new ApiResponse(true, 'Xóa phim thành công', null);
  }

  async getMovie(id: number): Promise<ApiResponse<Movie & IMovieRating>> {
    const movie = await this.movieRepository.findOne({ where: { id } });
    if (!movie) {
      throw new CustomException(
        HttpStatus.NOT_FOUND,
        'MOVIE_NOT_FOUND',
        'Không tìm thấy phim',
      );
    }
    const ratings = await loadMovieRatings(this.movieRepository.manager, [id]);
    return new ApiResponse(true, 'Lấy thông tin phim thành công', {
      ...movie,
      ...(ratings.get(id) ?? NO_RATING),
    });
  }

  /** Các thể loại đang có phim để khách chọn lọc, không hiện thể loại rỗng. */
  async getPublicGenres(): Promise<ApiResponse<string[]>> {
    const rows = await this.movieRepository
      .createQueryBuilder('movie')
      .select('DISTINCT unnest(movie.genres)', 'genre')
      .where('movie.status != :stopped', { stopped: EMovieStatus.STOPPED })
      .getRawMany<{ genre: string }>();
    const used = new Set(rows.map((row) => row.genre));
    return new ApiResponse(
      true,
      'Lấy danh sách thể loại thành công',
      MOVIE_GENRES.filter((genre) => used.has(genre)),
    );
  }

  /**
   * Lấy danh sách phim có phân trang, whitelist cột sắp xếp và lọc theo thể loại/trạng thái/từ khóa.
   */
  async getAllMovies(
    query: GetMoviesQueryDto,
  ): Promise<ApiResponse<IMovieListItemResponse[]>> {
    const {
      page,
      pageSize,
      sortBy,
      sortOrder,
      isPublic,
      genres,
      status,
      search,
    } = query;
    const skip = (page - 1) * pageSize;

    // Whitelist cột sắp xếp để chống lỗi EntityPropertyNotFoundError khi truyền tên cột bất kỳ
    const sortColumn =
      (sortBy ? ALLOWED_MOVIE_SORT_COLUMNS[sortBy] : undefined) ?? 'movie.id';

    const qb = this.movieRepository
      .createQueryBuilder('movie')
      .skip(skip)
      .take(pageSize);

    if (isPublic && sortColumn === 'movie.id') {
      // Mặc định của trang khách: phim đang chiếu trước, trong mỗi nhóm phim mới hơn đứng trước
      qb.orderBy('movie.status', 'ASC').addOrderBy(
        'movie.releaseDate',
        'DESC',
        'NULLS LAST',
      );
    } else {
      qb.orderBy(sortColumn, sortOrder);
    }
    qb.addOrderBy('movie.id', 'DESC');
    if (isPublic) {
      qb.andWhere('movie.status != :stopped', {
        stopped: EMovieStatus.STOPPED,
      });
    }

    if (genres && genres.length > 0) {
      // Phim có ít nhất một trong các thể loại đã chọn, dùng được chỉ mục GIN
      qb.andWhere('movie.genres && ARRAY[:...genres]::text[]', { genres });
    }

    if (status) {
      qb.andWhere('movie.status = :status', { status });
    }

    if (search && search.trim().length > 0) {
      const escapedSearch = search
        .trim()
        .replace(/[\\%_]/g, (char) => `\\${char}`);
      qb.andWhere(
        `(unaccent(movie.title) ILIKE unaccent(:search) ESCAPE '\\' OR unaccent(movie.director) ILIKE unaccent(:search) ESCAPE '\\' OR unaccent(movie.cast) ILIKE unaccent(:search) ESCAPE '\\')`,
        { search: `%${escapedSearch}%` },
      );
    }

    const [movies, totalItems] = await qb.getManyAndCount();
    const totalPages = Math.ceil(totalItems / pageSize);

    const ratings = await loadMovieRatings(
      this.movieRepository.manager,
      movies.map((movie) => movie.id),
    );
    const formattedMovies: IMovieListItemResponse[] = movies.map((movie) => ({
      id: movie.id,
      name: movie.title,
      imageUrl: movie.posterUrl,
      posterUrl: movie.posterUrl,
      releaseDate: movie.releaseDate,
      screeningEndDate: movie.screeningEndDate,
      genre: movie.genre,
      genres: movie.genres,
      director: movie.director,
      cast: movie.cast,
      language: movie.language,
      ageLimit: movie.ageLimit,
      ageRating: movie.ageRating,
      durationMinutes: movie.durationMinutes,
      description: movie.description,
      trailerUrl: movie.trailerUrl,
      status: movie.status,
      ...(ratings.get(movie.id) ?? NO_RATING),
    }));

    return new ApiResponse(
      true,
      'Lấy danh sách phim thành công',
      formattedMovies,
      { page, pageSize, totalItems, totalPages },
    );
  }

  private assertDateOrder(
    releaseDate: Date | string | null | undefined,
    screeningEndDate: Date | string | null | undefined,
  ): void {
    if (
      releaseDate &&
      screeningEndDate &&
      toDateOnly(screeningEndDate) < toDateOnly(releaseDate)
    ) {
      throw new CustomException(
        HttpStatus.BAD_REQUEST,
        'INVALID_SCREENING_DATES',
        'Ngày kết thúc chiếu không được trước ngày khởi chiếu',
      );
    }
  }

  /** Suất phải hủy khi ngừng chiếu phim hoặc rút ngắn ngày chiếu, kể cả suất chưa ai đặt. */
  private async findShowtimesToCancel(
    movie: Movie,
    request: UpdateMovieRequestDto,
  ): Promise<IAffectedShowtime[]> {
    if (
      request.status === EMovieStatus.STOPPED &&
      movie.status !== EMovieStatus.STOPPED
    ) {
      return this.impactService.findUpcoming({ movieId: movie.id });
    }
    if (request.screeningEndDate) {
      // Ngày kết thúc vẫn được chiếu đến hết ngày theo giờ Việt Nam
      const lastDay = request.screeningEndDate.toISOString().slice(0, 10);
      return this.impactService.findUpcoming({
        movieId: movie.id,
        startsAfter: new Date(`${lastDay}T23:59:59.999${VIETNAM_OFFSET}`),
      });
    }
    return [];
  }

  private async resolvePosterUrl(
    request: CreateMovieRequestDto | UpdateMovieRequestDto,
    poster?: Express.Multer.File,
    currentPosterUrl?: string,
  ): Promise<string | undefined> {
    if (poster) {
      const uploaded = await this.cloudinaryService.uploadImage(poster);
      return uploaded.secure_url;
    }
    if (request.posterUrl) return request.posterUrl;
    if (request.imageUrl) return request.imageUrl;
    return currentPosterUrl;
  }

  private async invalidateHomeCache(): Promise<void> {
    try {
      await this.redisService.del(HOME_CACHE_KEY);
    } catch {
      // Bỏ qua nếu Redis tạm gián đoạn vì dữ liệu DB đã lưu thành công
    }
  }
}
