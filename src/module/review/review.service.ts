import { HttpStatus, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ApiResponse } from '../../core/dto/ApiResponse.dto';
import { PaginationQueryDto } from '../../core/dto/pagination-query.dto';
import { CustomException } from '../../core/exceptions/custom.exception';
import { Booking } from '../booking/entities/booking.entity';
import { EBookingStatus } from '../booking/enums/booking.enum';
import {
  GetAdminReviewsQueryDto,
  MAX_RATING,
  SaveReviewDto,
} from './dto/review.dto';
import { MovieReview } from './entities/movie-review.entity';
import {
  IMovieRating,
  loadMovieRatings,
  NO_RATING,
} from './utils/movie-rating';

export interface IReviewItem {
  id: number;
  authorName: string;
  rating: number;
  comment: string | null;
  createdAt: Date;
}

export interface IMovieReviewsResponse extends IMovieRating {
  // Số bài theo từng mức sao, phần tử đầu là 5 sao
  distribution: Array<{ rating: number; count: number }>;
  items: IReviewItem[];
}

export interface IMyReviewResponse {
  canReview: boolean;
  review:
    | (Pick<IReviewItem, 'id' | 'rating' | 'comment'> & {
        isHidden: boolean;
      })
    | null;
}

export interface IAdminReviewItem extends IReviewItem {
  authorEmail: string;
  movieId: number;
  movieTitle: string;
  isHidden: boolean;
}

@Injectable()
export class ReviewService {
  constructor(
    @InjectRepository(MovieReview)
    private readonly reviewRepository: Repository<MovieReview>,
    @InjectRepository(Booking)
    private readonly bookingRepository: Repository<Booking>,
  ) {}

  /** Đánh giá công khai của một phim kèm điểm trung bình và số bài theo từng mức sao. */
  async getMovieReviews(
    movieId: number,
    { page, pageSize }: PaginationQueryDto,
  ): Promise<ApiResponse<IMovieReviewsResponse>> {
    const [[reviews, totalItems], ratings, countRows] = await Promise.all([
      this.reviewRepository.findAndCount({
        where: { movieId, isHidden: false },
        relations: { user: true },
        select: { user: { id: true, fullName: true } },
        order: { createdAt: 'DESC', id: 'DESC' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      loadMovieRatings(this.reviewRepository.manager, [movieId]),
      this.reviewRepository
        .createQueryBuilder('review')
        .select('review.rating', 'rating')
        .addSelect('COUNT(*)', 'count')
        .where('review.movieId = :movieId AND review.isHidden = false', {
          movieId,
        })
        .groupBy('review.rating')
        .getRawMany<{ rating: number; count: string }>(),
    ]);
    const countByRating = new Map(
      countRows.map((row) => [Number(row.rating), Number(row.count)]),
    );
    return new ApiResponse(
      true,
      'Lấy đánh giá phim thành công',
      {
        ...(ratings.get(movieId) ?? NO_RATING),
        distribution: Array.from({ length: MAX_RATING }, (_, index) => {
          const rating = MAX_RATING - index;
          return { rating, count: countByRating.get(rating) ?? 0 };
        }),
        items: reviews.map((review) => this.toPublicItem(review)),
      },
      {
        page,
        pageSize,
        totalItems,
        totalPages: Math.ceil(totalItems / pageSize),
      },
    );
  }

  /** Bài của chính khách và khách có được đánh giá phim này không. */
  async getMyReview(
    userId: number,
    movieId: number,
  ): Promise<ApiResponse<IMyReviewResponse>> {
    const [canReview, review] = await Promise.all([
      this.hasWatched(userId, movieId),
      this.reviewRepository.findOne({ where: { userId, movieId } }),
    ]);
    return new ApiResponse(true, 'Lấy đánh giá của bạn thành công', {
      canReview,
      review: review && {
        id: review.id,
        rating: review.rating,
        comment: review.comment,
        isHidden: review.isHidden,
      },
    });
  }

  /**
   * Gửi hoặc sửa đánh giá. Mỗi khách một bài cho mỗi phim, gửi lại là sửa bài cũ.
   * Sửa bài đang bị ẩn thì bài vẫn ẩn, tránh đăng lại nội dung đã bị quản lý gỡ.
   *
   * @throws CustomException (403) Khi khách chưa xem phim này
   */
  async saveReview(
    userId: number,
    movieId: number,
    { rating, comment }: SaveReviewDto,
  ): Promise<ApiResponse<null>> {
    if (!(await this.hasWatched(userId, movieId))) {
      throw new CustomException(
        HttpStatus.FORBIDDEN,
        'REVIEW_NOT_ALLOWED',
        'Bạn đánh giá được sau khi xem phim này tại rạp',
      );
    }
    // Ghi đè bằng một lệnh để bấm gửi hai lần không tạo hai bài
    await this.reviewRepository.upsert(
      { userId, movieId, rating, comment: comment || null },
      ['userId', 'movieId'],
    );
    return new ApiResponse(true, 'Cảm ơn bạn đã đánh giá', null);
  }

  async deleteMyReview(
    userId: number,
    movieId: number,
  ): Promise<ApiResponse<null>> {
    // Bài đang bị ẩn thì giữ lại, nếu không khách xóa rồi gửi lại là hiện như cũ
    const { affected } = await this.reviewRepository.delete({
      userId,
      movieId,
      isHidden: false,
    });
    if (!affected) {
      throw new CustomException(
        HttpStatus.NOT_FOUND,
        'REVIEW_NOT_FOUND',
        'Không tìm thấy đánh giá để xóa',
      );
    }
    return new ApiResponse(true, 'Đã xóa đánh giá', null);
  }

  async getAdminReviews({
    page,
    pageSize,
    movieId,
    rating,
    visibility,
  }: GetAdminReviewsQueryDto): Promise<ApiResponse<IAdminReviewItem[]>> {
    const [reviews, totalItems] = await this.reviewRepository.findAndCount({
      where: {
        movieId,
        rating,
        isHidden: visibility && visibility === 'hidden',
      },
      relations: { user: true, movie: true },
      select: {
        user: { id: true, fullName: true, email: true },
        movie: { id: true, title: true },
      },
      order: { createdAt: 'DESC', id: 'DESC' },
      skip: (page - 1) * pageSize,
      take: pageSize,
    });
    return new ApiResponse(
      true,
      'Lấy danh sách đánh giá thành công',
      reviews.map((review) => ({
        ...this.toPublicItem(review),
        authorEmail: review.user.email,
        movieId: review.movieId,
        movieTitle: review.movie.title,
        isHidden: review.isHidden,
      })),
      {
        page,
        pageSize,
        totalItems,
        totalPages: Math.ceil(totalItems / pageSize),
      },
    );
  }

  async setHidden(id: number, isHidden: boolean): Promise<ApiResponse<null>> {
    const { affected } = await this.reviewRepository.update(
      { id },
      { isHidden },
    );
    if (!affected) {
      throw new CustomException(
        HttpStatus.NOT_FOUND,
        'REVIEW_NOT_FOUND',
        'Không tìm thấy đánh giá',
      );
    }
    return new ApiResponse(
      true,
      isHidden ? 'Đã ẩn đánh giá' : 'Đã hiện lại đánh giá',
      null,
    );
  }

  /** Đã xem nghĩa là có đơn đã trả tiền và suất chiếu đã kết thúc. */
  private hasWatched(userId: number, movieId: number): Promise<boolean> {
    return this.bookingRepository
      .createQueryBuilder('booking')
      .innerJoin('booking.showtime', 'showtime')
      .where('booking.userId = :userId', { userId })
      .andWhere('booking.status = :paid', { paid: EBookingStatus.PAID })
      .andWhere('showtime.movieId = :movieId', { movieId })
      .andWhere('showtime.movieEndTime < now()')
      .getExists();
  }

  private toPublicItem(review: MovieReview): IReviewItem {
    return {
      id: review.id,
      authorName: review.user.fullName,
      rating: review.rating,
      comment: review.comment,
      createdAt: review.createdAt,
    };
  }
}
