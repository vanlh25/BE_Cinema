import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsDateString,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { EDiscountType } from '../enums/promotion.enum';

const DAYS_PER_WEEK = 7;
const MAX_PROMOTION_CINEMAS = 100;

/** Điều kiện áp dụng dùng chung khi tạo và sửa mã. */
export class PromotionConditionsDto {
  // Tổng vé và bắp nước tối thiểu; để trống là không yêu cầu
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'Đơn tối thiểu phải là số nguyên' })
  @Min(1, { message: 'Đơn tối thiểu phải lớn hơn 0' })
  minOrderAmount?: number | null;

  // Trần tiền giảm, chỉ có ý nghĩa với mã theo phần trăm
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'Mức giảm tối đa phải là số nguyên' })
  @Min(1, { message: 'Mức giảm tối đa phải lớn hơn 0' })
  maxDiscountAmount?: number | null;

  // Thứ của suất chiếu, 1 là thứ Hai và 7 là Chủ nhật; để trống là mọi ngày
  @IsOptional()
  @IsArray({ message: 'Ngày áp dụng phải là danh sách' })
  @ArrayMaxSize(DAYS_PER_WEEK, { message: 'Ngày áp dụng không hợp lệ' })
  @ArrayUnique({ message: 'Ngày áp dụng bị trùng' })
  @IsInt({ each: true, message: 'Ngày áp dụng không hợp lệ' })
  @Min(1, { each: true, message: 'Ngày áp dụng không hợp lệ' })
  @Max(DAYS_PER_WEEK, { each: true, message: 'Ngày áp dụng không hợp lệ' })
  weekdays?: number[] | null;

  // Rạp áp dụng; để trống là mọi rạp
  @IsOptional()
  @IsArray({ message: 'Rạp áp dụng phải là danh sách' })
  @ArrayMaxSize(MAX_PROMOTION_CINEMAS, { message: 'Chọn quá nhiều rạp' })
  @ArrayUnique({ message: 'Rạp áp dụng bị trùng' })
  @IsInt({ each: true, message: 'Rạp áp dụng không hợp lệ' })
  @Min(1, { each: true, message: 'Rạp áp dụng không hợp lệ' })
  cinemaIds?: number[] | null;
}

export class CreatePromotionDto extends PromotionConditionsDto {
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

export class UpdatePromotionDto extends PromotionConditionsDto {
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

  // Có suất chiếu thì kiểm tra thêm ngày và rạp áp dụng
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'ID suất chiếu phải là số nguyên' })
  @Min(1, { message: 'ID suất chiếu không hợp lệ' })
  showtimeId?: number;

  // Tổng vé và bắp nước đang chọn, để báo sớm khi chưa đủ mức tối thiểu
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'Giá trị đơn phải là số nguyên' })
  @Min(0, { message: 'Giá trị đơn không được âm' })
  orderAmount?: number;
}
