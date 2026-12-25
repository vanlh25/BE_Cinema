import { Transform } from 'class-transformer';
import {
  Equals,
  IsBoolean,
  IsEmail,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';
import { normalizeVietnamPhone } from '../utils/vietnam-phone';

const VIETNAM_MOBILE_REGEX = /^0(3|5|7|8|9)\d{8}$/;

/** Thông tin người mua không có tài khoản, dùng để gửi vé và tra cứu lại. */
export class GuestInfoDto {
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString({ message: 'Họ tên phải là chuỗi ký tự' })
  @IsNotEmpty({ message: 'Vui lòng nhập họ và tên' })
  @MaxLength(120, { message: 'Họ và tên tối đa 120 ký tự' })
  fullName: string;

  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? normalizeVietnamPhone(value) : value,
  )
  @Matches(VIETNAM_MOBILE_REGEX, {
    message: 'Số điện thoại phải là số di động Việt Nam gồm 10 chữ số',
  })
  phone: string;

  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value,
  )
  @IsEmail({}, { message: 'Email không hợp lệ' })
  @MaxLength(255, { message: 'Email tối đa 255 ký tự' })
  email: string;

  @Equals(true, { message: 'Bạn cần đồng ý với điều khoản sử dụng' })
  isTermsAccepted: boolean;

  // Chỉ bắt buộc với phim có giới hạn tuổi
  @IsOptional()
  @IsBoolean({ message: 'Xác nhận độ tuổi không hợp lệ' })
  isAgeConfirmed?: boolean;
}
