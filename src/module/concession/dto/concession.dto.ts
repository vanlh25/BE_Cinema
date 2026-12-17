import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUrl,
  MaxLength,
  Min,
} from 'class-validator';
import { PaginationQueryDto } from '../../../core/dto/pagination-query.dto';

export class GetConcessionsQueryDto extends PaginationQueryDto {
  @IsOptional()
  @IsString({ message: 'Từ khóa tìm kiếm phải là chuỗi ký tự' })
  @MaxLength(100, { message: 'Từ khóa tìm kiếm tối đa 100 ký tự' })
  search?: string;

  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    value === 'true' || value === true,
  )
  @IsBoolean()
  inStockOnly?: boolean;

  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    value === 'true' || value === true,
  )
  @IsBoolean()
  includeInactive?: boolean;
}

export class CreateConcessionProductDto {
  @IsString({ message: 'Tên sản phẩm phải là chuỗi ký tự' })
  @IsNotEmpty({ message: 'Vui lòng nhập tên sản phẩm' })
  @MaxLength(150, { message: 'Tên sản phẩm tối đa 150 ký tự' })
  name: string;

  @IsOptional()
  @IsString({ message: 'Mô tả sản phẩm phải là chuỗi ký tự' })
  @MaxLength(1000, { message: 'Mô tả sản phẩm tối đa 1000 ký tự' })
  description?: string | null;

  @IsOptional()
  @IsUrl({}, { message: 'Đường dẫn ảnh sản phẩm không hợp lệ' })
  @MaxLength(500, { message: 'Đường dẫn ảnh tối đa 500 ký tự' })
  imageUrl?: string | null;

  @Type(() => Number)
  @IsInt({ message: 'Giá sản phẩm phải là số nguyên' })
  @Min(0, { message: 'Giá sản phẩm không được âm' })
  price: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'Số lượng tồn kho phải là số nguyên' })
  @Min(0, { message: 'Số lượng tồn kho không được âm' })
  stockQuantity?: number;

  @IsOptional()
  @IsBoolean({ message: 'Trạng thái hoạt động phải là kiểu boolean' })
  isActive?: boolean;
}

export class UpdateConcessionProductDto {
  @IsOptional()
  @IsString({ message: 'Tên sản phẩm phải là chuỗi ký tự' })
  @IsNotEmpty({ message: 'Tên sản phẩm không được để trống' })
  @MaxLength(150, { message: 'Tên sản phẩm tối đa 150 ký tự' })
  name?: string;

  @IsOptional()
  @IsString({ message: 'Mô tả sản phẩm phải là chuỗi ký tự' })
  @MaxLength(1000, { message: 'Mô tả sản phẩm tối đa 1000 ký tự' })
  description?: string | null;

  @IsOptional()
  @IsUrl({}, { message: 'Đường dẫn ảnh sản phẩm không hợp lệ' })
  @MaxLength(500, { message: 'Đường dẫn ảnh tối đa 500 ký tự' })
  imageUrl?: string | null;

  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'Giá sản phẩm phải là số nguyên' })
  @Min(0, { message: 'Giá sản phẩm không được âm' })
  price?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'Số lượng tồn kho phải là số nguyên' })
  @Min(0, { message: 'Số lượng tồn kho không được âm' })
  stockQuantity?: number;

  @IsOptional()
  @IsBoolean({ message: 'Trạng thái hoạt động phải là kiểu boolean' })
  isActive?: boolean;
}
