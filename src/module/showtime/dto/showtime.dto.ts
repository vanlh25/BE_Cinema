import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsDateString,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsOptional,
  Matches,
  Min,
} from 'class-validator';
import { PaginationQueryDto } from '../../../core/dto/pagination-query.dto';
import { EMovieFormat } from '../../movie/enums/movie.enum';
import {
  ELanguageVersion,
  EShowtimeStatus,
} from '../enums/EShowTimeStatus.enum';

export const MAX_BULK_TIME_SLOTS = 20;
const TIME_SLOT_REGEX = /^([01]\d|2[0-3]):[0-5]\d$/;

export class GetShowtimesQueryDto extends PaginationQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  movieId?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  cinemaId?: number;

  @IsOptional()
  @IsEnum(EShowtimeStatus)
  status?: EShowtimeStatus;

  @IsOptional()
  @IsDateString()
  date?: string;
}

export class GetCinemaShowtimesQueryDto {
  @IsOptional()
  @IsDateString()
  fromDate?: string;

  @IsOptional()
  @IsDateString()
  toDate?: string;

  @IsOptional()
  @Transform(
    ({ value }: { value: unknown }) => value === 'true' || value === true,
  )
  @IsBoolean()
  includePast?: boolean;
}

export class CreateShowtimeDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  movieId: number;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  roomId: number;

  @IsDateString()
  @IsNotEmpty()
  publicStartTime: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  preShowMinutes?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  postMovieBufferMinutes?: number;

  @IsEnum(EMovieFormat)
  @IsNotEmpty()
  format: EMovieFormat;

  @IsOptional()
  @IsEnum(EShowtimeStatus)
  status?: EShowtimeStatus;

  // Quản lý xác nhận cố ý xếp suất trước ngày khởi chiếu
  @IsOptional()
  @IsBoolean()
  isEarlyScreening?: boolean;

  // Quản lý đồng ý mở lại phim đã ngừng chiếu
  @IsOptional()
  @IsBoolean()
  isConfirmed?: boolean;

  @IsOptional()
  @IsEnum(ELanguageVersion, { message: 'Loại phụ đề, lồng tiếng không hợp lệ' })
  languageVersion?: ELanguageVersion;
}

export class UpdateShowtimeDto {
  @IsOptional()
  @IsDateString()
  publicStartTime?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  preShowMinutes?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  postMovieBufferMinutes?: number;

  @IsOptional()
  @IsEnum(EMovieFormat)
  format?: EMovieFormat;

  @IsOptional()
  @IsEnum(EShowtimeStatus)
  status?: EShowtimeStatus;

  // Quản lý đã xem số vé bị ảnh hưởng và đồng ý tiếp tục
  @IsOptional()
  @IsBoolean()
  isConfirmed?: boolean;

  // Quản lý xác nhận cố ý xếp suất trước ngày khởi chiếu
  @IsOptional()
  @IsBoolean()
  isEarlyScreening?: boolean;

  @IsOptional()
  @IsEnum(ELanguageVersion, { message: 'Loại phụ đề, lồng tiếng không hợp lệ' })
  languageVersion?: ELanguageVersion;
}

export class BulkCreateShowtimeDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  movieId: number;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  cinemaId: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  primaryRoomId?: number;

  @IsDateString()
  @IsNotEmpty()
  startDate: string;

  @IsDateString()
  @IsNotEmpty()
  endDate: string;

  @IsArray({ message: 'Danh sách khung giờ phải là mảng' })
  @ArrayMinSize(1, { message: 'Vui lòng cung cấp ít nhất 1 khung giờ' })
  @ArrayMaxSize(MAX_BULK_TIME_SLOTS, {
    message: `Chỉ được tạo tối đa ${MAX_BULK_TIME_SLOTS} khung giờ mỗi ngày`,
  })
  @ArrayUnique({ message: 'Danh sách khung giờ không được trùng lặp' })
  @Matches(TIME_SLOT_REGEX, {
    each: true,
    message: 'Khung giờ phải đúng định dạng HH:mm (ví dụ 09:30, 20:00)',
  })
  timeSlots: string[];

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  preShowMinutes?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  postMovieBufferMinutes?: number;

  @IsEnum(EMovieFormat)
  @IsNotEmpty()
  format: EMovieFormat;

  @IsOptional()
  @IsEnum(EShowtimeStatus)
  status?: EShowtimeStatus;

  // Quản lý xác nhận cố ý xếp suất trước ngày khởi chiếu
  @IsOptional()
  @IsBoolean()
  isEarlyScreening?: boolean;

  // Quản lý đồng ý mở lại phim đã ngừng chiếu
  @IsOptional()
  @IsBoolean()
  isConfirmed?: boolean;

  @IsOptional()
  @IsEnum(ELanguageVersion, { message: 'Loại phụ đề, lồng tiếng không hợp lệ' })
  languageVersion?: ELanguageVersion;
}
