import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUrl,
  Max,
  MaxLength,
  Min,
  NotEquals,
  ValidateNested,
} from 'class-validator';
import { PaginationQueryDto } from '../../../core/dto/pagination-query.dto';

const MAX_STOCK_CHANGE = 100_000;
const MAX_CINEMAS_PER_REQUEST = 100;

export class GetConcessionsQueryDto extends PaginationQueryDto {
  // Có rạp thì trả tồn kho của rạp đó, không có thì trả tổng mọi rạp
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'Rạp không hợp lệ' })
  @Min(1, { message: 'Rạp không hợp lệ' })
  cinemaId?: number;

  @IsOptional()
  @IsString({ message: 'Từ khóa tìm kiếm phải là chuỗi ký tự' })
  @MaxLength(100, { message: 'Từ khóa tìm kiếm tối đa 100 ký tự' })
  search?: string;

  @IsOptional()
  @Transform(
    ({ value }: { value: unknown }) => value === 'true' || value === true,
  )
  @IsBoolean()
  inStockOnly?: boolean;

  @IsOptional()
  @Transform(
    ({ value }: { value: unknown }) => value === 'true' || value === true,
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

  // Số lượng ban đầu của mỗi rạp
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
  @IsBoolean({ message: 'Trạng thái hoạt động phải là kiểu boolean' })
  isActive?: boolean;
}

export class StockChangeDto {
  @Type(() => Number)
  @IsInt({ message: 'Rạp không hợp lệ' })
  @Min(1, { message: 'Rạp không hợp lệ' })
  cinemaId: number;

  // Phần tăng hoặc giảm, không phải số tồn mới: quầy vẫn bán trong lúc quản lý nhập kho
  @Type(() => Number)
  @IsInt({ message: 'Số lượng thay đổi phải là số nguyên' })
  @NotEquals(0, { message: 'Số lượng thay đổi phải khác 0' })
  @Min(-MAX_STOCK_CHANGE, { message: 'Số lượng thay đổi quá lớn' })
  @Max(MAX_STOCK_CHANGE, { message: 'Số lượng thay đổi quá lớn' })
  change: number;
}

export class AdjustStocksDto {
  @IsArray({ message: 'Danh sách thay đổi phải là mảng' })
  @ArrayMinSize(1, { message: 'Chưa có thay đổi nào' })
  @ArrayMaxSize(MAX_CINEMAS_PER_REQUEST, {
    message: `Mỗi lần chỉ sửa tối đa ${MAX_CINEMAS_PER_REQUEST} rạp`,
  })
  @ArrayUnique((item: StockChangeDto) => item?.cinemaId, {
    message: 'Mỗi rạp chỉ được có một thay đổi',
  })
  @ValidateNested({ each: true })
  @Type(() => StockChangeDto)
  changes: StockChangeDto[];
}
