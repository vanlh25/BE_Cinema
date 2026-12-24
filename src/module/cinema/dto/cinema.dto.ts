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

export class CreateCinemaDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  name: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  address: string;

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
