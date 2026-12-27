import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsInt,
  IsOptional,
  Min,
  ValidateNested,
} from 'class-validator';
import { ConcessionItemDto, MAX_CONCESSION_ITEMS } from './booking.dto';

export class UpdateBookingConcessionsDto {
  @IsOptional()
  @IsArray({ message: 'Danh sách bắp nước phải là mảng' })
  @ArrayMaxSize(MAX_CONCESSION_ITEMS, {
    message: `Chỉ được chọn tối đa ${MAX_CONCESSION_ITEMS} loại bắp nước`,
  })
  @ValidateNested({ each: true })
  @Type(() => ConcessionItemDto)
  concessions?: ConcessionItemDto[];

  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'Số điểm sử dụng phải là số nguyên' })
  @Min(0, { message: 'Số điểm sử dụng không được âm' })
  pointsToUse?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'ID combo đổi điểm phải là số nguyên' })
  @Min(1, { message: 'ID combo đổi điểm không hợp lệ' })
  redeemConcessionId?: number;
}
