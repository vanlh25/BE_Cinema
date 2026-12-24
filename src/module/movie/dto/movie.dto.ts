import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsDate,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
  Min,
  IsBoolean,
} from 'class-validator';
import { PaginationQueryDto } from '../../../core/dto/pagination-query.dto';
import { EMovieStatus } from '../enums/movie.enum';

const MAX_MOVIE_ACTORS = 30;
const MAX_FILTER_GENRES = 20;

export class GetMoviesQueryDto extends PaginationQueryDto {
  @IsOptional()
  @IsString({ message: 'Trường sắp xếp phải là chuỗi ký tự' })
  sortBy?: string = 'id';

  @IsOptional()
  @Transform(({ value }: { value: unknown }) => {
    if (Array.isArray(value)) {
      return value
        .map((item) => String(item).trim())
        .filter((item) => item.length > 0);
    }
    if (typeof value === 'string' && value.trim().length > 0) {
      return value
        .split(',')
        .map((item) => item.trim())
        .filter((item) => item.length > 0);
    }
    return [];
  })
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

  @IsString({ message: 'Thể loại phim phải là chuỗi ký tự' })
  @IsNotEmpty({ message: 'Vui lòng nhập thể loại phim' })
  @MaxLength(150)
  genre: string;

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
  @Type(() => Number)
  @IsInt({ message: 'Giới hạn độ tuổi phải là số nguyên' })
  @Min(0, { message: 'Giới hạn độ tuổi không được âm' })
  ageLimit?: number;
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
  @IsString()
  @MaxLength(150)
  genre?: string;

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
  @Type(() => Number)
  @IsInt()
  @Min(0)
  ageLimit?: number;

  // Quản lý đã xem số vé bị ảnh hưởng và đồng ý tiếp tục; form có ảnh gửi giá trị dạng chuỗi
  @IsOptional()
  @Transform(
    ({ value }: { value: unknown }) => value === true || value === 'true',
  )
  @IsBoolean()
  isConfirmed?: boolean;
}
