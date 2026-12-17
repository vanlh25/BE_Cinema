import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsDateString,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
  Min,
} from 'class-validator';
import { EDiscountType } from '../enums/promotion.enum';

export class CreatePromotionDto {
  @IsString({ message: 'Mã khuyến mãi phải là chuỗi ký tự' })
  @IsNotEmpty({ message: 'Vui lòng nhập mã khuyến mãi' })
  @MaxLength(50, { message: 'Mã khuyến mãi tối đa 50 ký tự' })
  code: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;

  @IsEnum(EDiscountType, { message: 'Loại giảm giá không hợp lệ' })
  @IsNotEmpty({ message: 'Vui lòng chọn loại giảm giá' })
  discountType: EDiscountType;

  @Type(() => Number)
  @IsInt({ message: 'Giá trị giảm phải là số nguyên' })
  @Min(1, { message: 'Giá trị giảm phải lớn hơn 0' })
  discountValue: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'ID phim phải là số nguyên' })
  @Min(1, { message: 'ID phim không hợp lệ' })
  movieId?: number;

  @IsDateString({}, { message: 'Ngày bắt đầu không đúng định dạng' })
  @IsNotEmpty({ message: 'Vui lòng chọn ngày bắt đầu' })
  startDate: string;

  @IsDateString({}, { message: 'Ngày kết thúc không đúng định dạng' })
  @IsNotEmpty({ message: 'Vui lòng chọn ngày kết thúc' })
  endDate: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'Giới hạn lượt sử dụng phải là số nguyên' })
  @Min(1, { message: 'Giới hạn lượt sử dụng tối thiểu là 1' })
  maxUsage?: number;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class UpdatePromotionDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty({ message: 'Mã khuyến mãi không được để trống' })
  @MaxLength(50)
  code?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;

  @IsOptional()
  @IsEnum(EDiscountType)
  discountType?: EDiscountType;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  discountValue?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  movieId?: number | null;

  @IsOptional()
  @IsDateString()
  startDate?: string;

  @IsOptional()
  @IsDateString()
  endDate?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  maxUsage?: number | null;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class CheckPromotionDto {
  @IsString({ message: 'Mã khuyến mãi phải là chuỗi ký tự' })
  @IsNotEmpty({ message: 'Vui lòng nhập mã khuyến mãi' })
  @MaxLength(50)
  code: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  movieId?: number;
}
