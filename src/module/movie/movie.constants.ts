import { EAgeRating } from './enums/movie.enum';

// Danh mục thể loại cố định để không có hai cách viết cho cùng một thể loại
export const MOVIE_GENRES: readonly string[] = [
  'Hành động',
  'Phiêu lưu',
  'Hoạt hình',
  'Hài',
  'Tội phạm',
  'Tài liệu',
  'Chính kịch',
  'Gia đình',
  'Giả tưởng',
  'Lịch sử',
  'Kinh dị',
  'Âm nhạc',
  'Bí ẩn',
  'Tình cảm',
  'Khoa học viễn tưởng',
  'Giật gân',
  'Chiến tranh',
  'Thể thao',
  'Tiểu sử',
];

export const MAX_GENRES_PER_MOVIE = 5;

// Tuổi tối thiểu theo từng nhãn; K là dưới 13 tuổi phải xem cùng người giám hộ
export const MIN_AGE_BY_RATING: Record<EAgeRating, number> = {
  [EAgeRating.P]: 0,
  [EAgeRating.K]: 0,
  [EAgeRating.T13]: 13,
  [EAgeRating.T16]: 16,
  [EAgeRating.T18]: 18,
};
