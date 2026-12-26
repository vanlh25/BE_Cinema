import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsDateString,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUrl,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

const trimText = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim() : value;
// Ô để trống trên form nghĩa là không có giá trị
const emptyToNull = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim() || null : value;

// SECURITY: chỉ nhận trang trong web hoặc https; chặn "//trang-la.com" và "javascript:"
const SAFE_LINK = /^(\/(?![/\\])|https:\/\/)\S*$/;
const HTTPS_URL = { protocols: ['https'], require_protocol: true };
const MAX_SORT_ORDER = 999;

/** Tạo và sửa banner gắn với một bộ phim hiển thị ở Hero đầu trang chủ. */
export class SaveBannerDto {
  @IsInt({ message: 'Vui lòng chọn phim cho banner' })
  @Min(1, { message: 'Mã phim không hợp lệ' })
  movieId: number;

  @IsOptional()
  @Transform(emptyToNull)
  @IsString({ message: 'Tiêu đề phải là chuỗi ký tự' })
  @MaxLength(150, { message: 'Tiêu đề tối đa 150 ký tự' })
  title?: string | null;

  @IsOptional()
  @Transform(emptyToNull)
  @IsUrl(HTTPS_URL, { message: 'Địa chỉ ảnh banner không hợp lệ' })
  @MaxLength(1000, { message: 'Địa chỉ ảnh quá dài' })
  imageUrl?: string | null;

  @IsOptional()
  @Transform(emptyToNull)
  @Matches(SAFE_LINK, {
    message: 'Đường dẫn phải bắt đầu bằng / hoặc https://',
  })
  @MaxLength(500, { message: 'Đường dẫn tối đa 500 ký tự' })
  linkUrl?: string | null;

  @IsInt({ message: 'Thứ tự phải là số nguyên' })
  @Min(0, { message: 'Thứ tự không được âm' })
  @Max(MAX_SORT_ORDER, { message: `Thứ tự tối đa ${MAX_SORT_ORDER}` })
  sortOrder: number;

  @IsOptional()
  @Transform(emptyToNull)
  @IsDateString({}, { message: 'Ngày bắt đầu không đúng định dạng' })
  startDate?: string | null;

  @IsOptional()
  @Transform(emptyToNull)
  @IsDateString({}, { message: 'Ngày kết thúc không đúng định dạng' })
  endDate?: string | null;

  @IsBoolean({ message: 'Trạng thái hiển thị không hợp lệ' })
  isActive: boolean;
}

export class SaveNewsDto {
  @Transform(trimText)
  @IsString({ message: 'Tiêu đề phải là chuỗi ký tự' })
  @IsNotEmpty({ message: 'Vui lòng nhập tiêu đề' })
  @MaxLength(200, { message: 'Tiêu đề tối đa 200 ký tự' })
  title: string;

  @Transform(trimText)
  @IsString({ message: 'Tóm tắt phải là chuỗi ký tự' })
  @IsNotEmpty({ message: 'Vui lòng nhập tóm tắt' })
  @MaxLength(400, { message: 'Tóm tắt tối đa 400 ký tự' })
  summary: string;

  @Transform(trimText)
  @IsString({ message: 'Nội dung phải là chuỗi ký tự' })
  @IsNotEmpty({ message: 'Vui lòng nhập nội dung' })
  @MaxLength(20000, { message: 'Nội dung tối đa 20.000 ký tự' })
  content: string;

  @IsOptional()
  @Transform(emptyToNull)
  @IsUrl(HTTPS_URL, { message: 'Địa chỉ ảnh bìa không hợp lệ' })
  @MaxLength(1000, { message: 'Địa chỉ ảnh quá dài' })
  coverUrl?: string | null;

  @IsBoolean({ message: 'Trạng thái đăng không hợp lệ' })
  isPublished: boolean;
}
