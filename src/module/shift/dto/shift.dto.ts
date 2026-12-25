import { Transform, Type } from 'class-transformer';
import {
  IsDateString,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { PaginationQueryDto } from '../../../core/dto/pagination-query.dto';

const MAX_DRAWER_CASH = 1_000_000_000;

export enum EShiftStatus {
  OPEN = 'OPEN',
  CLOSED = 'CLOSED',
}

export class OpenShiftDto {
  @Type(() => Number)
  @IsInt({ message: 'Tiền đầu ca phải là số nguyên' })
  @Min(0, { message: 'Tiền đầu ca không được âm' })
  @Max(MAX_DRAWER_CASH, { message: 'Tiền đầu ca quá lớn' })
  openingCash: number;

  // Chỉ quản lý cần chọn; nhân viên luôn mở ca ở rạp mình
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'Rạp không hợp lệ' })
  @Min(1, { message: 'Rạp không hợp lệ' })
  cinemaId?: number;
}

export class CloseShiftDto {
  @Type(() => Number)
  @IsInt({ message: 'Tiền mặt đếm được phải là số nguyên' })
  @Min(0, { message: 'Tiền mặt đếm được không được âm' })
  @Max(MAX_DRAWER_CASH, { message: 'Tiền mặt đếm được quá lớn' })
  countedCash: number;

  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString({ message: 'Ghi chú phải là chuỗi ký tự' })
  @MaxLength(500, { message: 'Ghi chú tối đa 500 ký tự' })
  note?: string;
}

export class GetShiftsQueryDto extends PaginationQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'Rạp không hợp lệ' })
  @Min(1, { message: 'Rạp không hợp lệ' })
  cinemaId?: number;

  @IsOptional()
  @IsEnum(EShiftStatus, { message: 'Trạng thái ca không hợp lệ' })
  status?: EShiftStatus;

  // Ngày mở ca theo giờ Việt Nam, dạng YYYY-MM-DD
  @IsOptional()
  @IsDateString({}, { message: 'Ngày không đúng định dạng' })
  date?: string;
}
