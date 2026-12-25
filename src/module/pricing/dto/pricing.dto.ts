import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsDateString,
  IsInt,
  IsNotEmpty,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

export const MAX_PRICE_CHANGE = 1_000_000;
export const MAX_TIME_SLOTS = 12;

/** Khoản cộng hoặc giảm: số nguyên đồng, không âm và có trần để chặn gõ nhầm. */
function IsMoneyChange(label: string): PropertyDecorator {
  return (target, key) => {
    Type(() => Number)(target, key);
    IsInt({ message: `${label} phải là số nguyên` })(target, key);
    Min(0, { message: `${label} không được âm` })(target, key);
    Max(MAX_PRICE_CHANGE, { message: `${label} quá lớn` })(target, key);
  };
}

export class PriceTimeSlotDto {
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/, {
    message: 'Giờ bắt đầu phải có dạng HH:mm',
  })
  startTime: string;

  // Âm là giảm giá, ví dụ suất sáng
  @Type(() => Number)
  @IsInt({ message: 'Mức cộng theo khung giờ phải là số nguyên' })
  @Min(-MAX_PRICE_CHANGE, { message: 'Mức giảm theo khung giờ quá lớn' })
  @Max(MAX_PRICE_CHANGE, { message: 'Mức cộng theo khung giờ quá lớn' })
  amount: number;
}

export class UpdatePriceRulesDto {
  @IsMoneyChange('Phụ thu ghế VIP')
  vipSeatSurcharge: number;

  @IsMoneyChange('Phụ thu ghế đôi')
  coupleSeatSurcharge: number;

  @IsMoneyChange('Phụ thu 3D')
  format3dSurcharge: number;

  @IsMoneyChange('Phụ thu ngày lễ')
  holidaySurcharge: number;

  @IsMoneyChange('Mức giảm học sinh, sinh viên')
  studentDiscount: number;

  @IsMoneyChange('Mức giảm trẻ em')
  childDiscount: number;

  @IsArray({ message: 'Danh sách khung giờ phải là mảng' })
  @ArrayMinSize(1, { message: 'Cần ít nhất một khung giờ' })
  @ArrayMaxSize(MAX_TIME_SLOTS, {
    message: `Chỉ được đặt tối đa ${MAX_TIME_SLOTS} khung giờ`,
  })
  @ValidateNested({ each: true })
  @Type(() => PriceTimeSlotDto)
  timeSlots: PriceTimeSlotDto[];
}

export class CreateHolidayDto {
  @IsDateString({ strict: true }, { message: 'Ngày lễ không đúng định dạng' })
  @Matches(/^\d{4}-\d{2}-\d{2}$/, {
    message: 'Ngày lễ phải có dạng YYYY-MM-DD',
  })
  date: string;

  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString({ message: 'Tên ngày lễ phải là chuỗi ký tự' })
  @IsNotEmpty({ message: 'Vui lòng nhập tên ngày lễ' })
  @MaxLength(100, { message: 'Tên ngày lễ tối đa 100 ký tự' })
  name: string;
}
