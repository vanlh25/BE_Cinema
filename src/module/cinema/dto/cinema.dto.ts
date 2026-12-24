import { Transform } from 'class-transformer';
import {
  IsEmail,
  IsBoolean,
  IsEnum,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';
import { PaginationQueryDto } from '../../../core/dto/pagination-query.dto';
import { ECinemaStatus } from '../enums/cinema.enum';

const trimText = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim() : value;

export class CreateCinemaDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  name: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  address: string;

  @Transform(trimText)
  @IsString()
  @IsNotEmpty({ message: 'Vui lòng nhập tỉnh hoặc thành phố' })
  @MaxLength(60)
  city: string;

  @IsString()
  @IsOptional()
  @Matches(/^\+?[0-9]{8,15}$/, { message: 'Số điện thoại không hợp lệ' })
  phone?: string;

  @IsEmail({}, { message: 'Email không hợp lệ' })
  @IsOptional()
  @MaxLength(120)
  email?: string;

  @IsEnum(ECinemaStatus)
  @IsOptional()
  status?: ECinemaStatus;
}

export class UpdateCinemaDto {
  @IsString()
  @IsOptional()
  @MaxLength(120)
  name?: string;

  @IsString()
  @IsOptional()
  @MaxLength(255)
  address?: string;

  @Transform(trimText)
  @IsString()
  @IsNotEmpty({ message: 'Vui lòng nhập tỉnh hoặc thành phố' })
  @IsOptional()
  @MaxLength(60)
  city?: string;

  @IsString()
  @IsOptional()
  @Matches(/^\+?[0-9]{8,15}$/, { message: 'Số điện thoại không hợp lệ' })
  phone?: string;

  @IsEmail({}, { message: 'Email không hợp lệ' })
  @IsOptional()
  @MaxLength(120)
  email?: string;

  @IsEnum(ECinemaStatus)
  @IsOptional()
  status?: ECinemaStatus;

  // Quản lý đã xem số vé bị ảnh hưởng và đồng ý tiếp tục
  @IsOptional()
  @IsBoolean()
  isConfirmed?: boolean;
}

export class GetCinemasQueryDto extends PaginationQueryDto {
  // Khớp đúng tên tỉnh thành trong danh sách /cinemas/cities
  @IsString()
  @IsOptional()
  @MaxLength(60)
  city?: string;

  @IsString()
  @IsOptional()
  @MaxLength(120)
  name?: string;

  @IsString()
  @IsOptional()
  @MaxLength(255)
  address?: string;

  @IsString()
  @IsOptional()
  @MaxLength(20)
  phone?: string;

  @IsString()
  @IsOptional()
  @MaxLength(120)
  email?: string;
}
