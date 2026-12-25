import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsDate,
  IsEnum,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
  Min,
  IsBoolean,
} from 'class-validator';
import { PaginationQueryDto } from '../../../core/dto/pagination-query.dto';
import { EAgeRating, EMovieStatus } from '../enums/movie.enum';
import { MAX_GENRES_PER_MOVIE, MOVIE_GENRES } from '../movie.constants';

const MAX_MOVIE_ACTORS = 30;
const MAX_FILTER_GENRES = 20;

/** Nhận danh sách dạng lặp khóa hoặc chuỗi phân cách dấu phẩy, bỏ mục trống. */
const toTextList = ({ value }: { value: unknown }): string[] | undefined => {
  if (value === undefined) {
    return undefined;
  }
  if (typeof value !== 'string' && !Array.isArray(value)) {
    return [];
  }
  const items: unknown[] = Array.isArray(value) ? value : value.split(',');
  return items.map((item) => String(item).trim()).filter(Boolean);
};

export class GetMoviesQueryDto extends PaginationQueryDto {
  @IsOptional()
  @IsString({ message: 'Trường sắp xếp phải là chuỗi ký tự' })
  sortBy?: string = 'id';

  @IsOptional()
  @IsIn(['ASC', 'DESC'], { message: 'Chiều sắp xếp không hợp lệ' })
  sortOrder?: 'ASC' | 'DESC' = 'DESC';

  // Trang khách chỉ hiện phim đang và sắp chiếu
  @IsOptional()
  @Transform(
    ({ value }: { value: unknown }) => value === true || value === 'true',
  )
  @IsBoolean()
  isPublic?: boolean;

  @IsOptional()
  @Transform(toTextList)
  @IsArray()
  @ArrayMaxSize(MAX_FILTER_GENRES)
  @IsString({ each: true })
  genres?: string[];

  @IsOptional()
  @IsEnum(EMovieStatus, { message: 'Trạng thái phim không hợp lệ' })
  status?: EMovieStatus;

  @IsOptional()
  @IsString({ message: 'Từ khóa tìm kiếm phải là chuỗi ký tự' })
  @MaxLength(120, { message: 'Từ khóa tìm kiếm tối đa 120 ký tự' })
  search?: string;
}

export class CreateMovieRequestDto {
  @IsString({ message: 'Tên phim phải là chuỗi ký tự' })
  @IsNotEmpty({ message: 'Vui lòng nhập tên phim' })
  @MaxLength(200, { message: 'Tên phim tối đa 200 ký tự' })
  name: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @IsEnum(EMovieStatus, { message: 'Trạng thái phim không hợp lệ' })
  status?: EMovieStatus;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  imageUrl?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  posterUrl?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  trailerUrl?: string;

  @Type(() => Number)
  @IsInt({ message: 'Thời lượng phim phải là số nguyên (phút)' })
  @Min(1, { message: 'Thời lượng phim phải lớn hơn 0 phút' })
  duration: number;

  @IsOptional()
  @Type(() => Date)
  @IsDate({ message: 'Ngày khởi chiếu không hợp lệ' })
  releaseDate?: Date;

  @IsOptional()
  @Type(() => Date)
  @IsDate({ message: 'Ngày kết thúc chiếu không hợp lệ' })
  screeningEndDate?: Date;

  @Transform(toTextList)
  @IsArray({ message: 'Thể loại phải là danh sách' })
  @ArrayMinSize(1, { message: 'Vui lòng chọn ít nhất 1 thể loại' })
  @ArrayMaxSize(MAX_GENRES_PER_MOVIE, {
    message: `Mỗi phim tối đa ${MAX_GENRES_PER_MOVIE} thể loại`,
  })
  @ArrayUnique({ message: 'Thể loại bị trùng' })
  @IsIn(MOVIE_GENRES, {
    each: true,
    message: 'Thể loại không có trong danh mục',
  })
  genres: string[];

  @IsOptional()
  @IsString()
  @MaxLength(150)
  director?: string;

  @IsOptional()
  @IsArray({ message: 'Danh sách diễn viên phải là mảng' })
  @ArrayMaxSize(MAX_MOVIE_ACTORS, {
    message: `Danh sách diễn viên tối đa ${MAX_MOVIE_ACTORS} người`,
  })
  @IsString({ each: true, message: 'Tên diễn viên phải là chuỗi ký tự' })
  actors?: string[];

  @IsOptional()
  @IsString()
  @MaxLength(100)
  language?: string;

  @IsOptional()
  @IsEnum(EAgeRating, { message: 'Nhãn độ tuổi không hợp lệ' })
  ageRating?: EAgeRating;
}

export class UpdateMovieRequestDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty({ message: 'Tên phim không được để trống' })
  @MaxLength(200)
  name?: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @IsEnum(EMovieStatus, { message: 'Trạng thái phim không hợp lệ' })
  status?: EMovieStatus;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  imageUrl?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  posterUrl?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  trailerUrl?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  duration?: number;

  @IsOptional()
  @Type(() => Date)
  @IsDate()
  releaseDate?: Date;

  @IsOptional()
  @Type(() => Date)
  @IsDate()
  screeningEndDate?: Date | null;

  @IsOptional()
  @Transform(toTextList)
  @IsArray({ message: 'Thể loại phải là danh sách' })
  @ArrayMinSize(1, { message: 'Vui lòng chọn ít nhất 1 thể loại' })
  @ArrayMaxSize(MAX_GENRES_PER_MOVIE, {
    message: `Mỗi phim tối đa ${MAX_GENRES_PER_MOVIE} thể loại`,
  })
  @ArrayUnique({ message: 'Thể loại bị trùng' })
  @IsIn(MOVIE_GENRES, {
    each: true,
    message: 'Thể loại không có trong danh mục',
  })
  genres?: string[];

  @IsOptional()
  @IsString()
  @MaxLength(150)
  director?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_MOVIE_ACTORS)
  @IsString({ each: true })
  actors?: string[];

  @IsOptional()
  @IsString()
  @MaxLength(100)
  language?: string;

  @IsOptional()
  @IsEnum(EAgeRating, { message: 'Nhãn độ tuổi không hợp lệ' })
  ageRating?: EAgeRating;

  // Quản lý đã xem số vé bị ảnh hưởng và đồng ý tiếp tục; form có ảnh gửi giá trị dạng chuỗi
  @IsOptional()
  @Transform(
    ({ value }: { value: unknown }) => value === true || value === 'true',
  )
  @IsBoolean()
  isConfirmed?: boolean;
}
