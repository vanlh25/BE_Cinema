import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { PaginationQueryDto } from '../../../core/dto/pagination-query.dto';

export const MAX_RATING = 5;
const MAX_COMMENT_LENGTH = 1000;

export class SaveReviewDto {
  @Type(() => Number)
  @IsInt({ message: 'Vui lòng chọn số sao' })
  @Min(1, { message: 'Số sao từ 1 đến 5' })
  @Max(MAX_RATING, { message: 'Số sao từ 1 đến 5' })
  rating: number;

  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString({ message: 'Nhận xét phải là chuỗi ký tự' })
  @MaxLength(MAX_COMMENT_LENGTH, {
    message: `Nhận xét tối đa ${MAX_COMMENT_LENGTH} ký tự`,
  })
  comment?: string;
}

export class GetAdminReviewsQueryDto extends PaginationQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'Phim không hợp lệ' })
  @Min(1, { message: 'Phim không hợp lệ' })
  movieId?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'Số sao không hợp lệ' })
  @Min(1, { message: 'Số sao không hợp lệ' })
  @Max(MAX_RATING, { message: 'Số sao không hợp lệ' })
  rating?: number;

  @IsOptional()
  @IsIn(['visible', 'hidden'], { message: 'Trạng thái đánh giá không hợp lệ' })
  visibility?: 'visible' | 'hidden';
}

export class SetReviewHiddenDto {
  @IsBoolean({ message: 'Trạng thái ẩn không hợp lệ' })
  isHidden: boolean;
}
