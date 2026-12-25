import { EntityManager } from 'typeorm';
import { MovieReview } from '../entities/movie-review.entity';

export interface IMovieRating {
  // Điểm trung bình một chữ số thập phân, null khi chưa có đánh giá
  ratingAverage: number | null;
  ratingCount: number;
}

export const NO_RATING: IMovieRating = { ratingAverage: null, ratingCount: 0 };

/** Điểm trung bình của nhiều phim trong một truy vấn, không tính bài đã ẩn. */
export async function loadMovieRatings(
  manager: EntityManager,
  movieIds: number[],
): Promise<Map<number, IMovieRating>> {
  if (movieIds.length === 0) {
    return new Map();
  }
  const rows = await manager
    .createQueryBuilder(MovieReview, 'review')
    .select('review.movieId', 'movieId')
    .addSelect('ROUND(AVG(review.rating), 1)', 'average')
    .addSelect('COUNT(*)', 'count')
    .where('review.movieId IN (:...movieIds)', { movieIds })
    .andWhere('review.isHidden = false')
    .groupBy('review.movieId')
    .getRawMany<{ movieId: number; average: string; count: string }>();
  return new Map(
    rows.map((row) => [
      Number(row.movieId),
      { ratingAverage: Number(row.average), ratingCount: Number(row.count) },
    ]),
  );
}
