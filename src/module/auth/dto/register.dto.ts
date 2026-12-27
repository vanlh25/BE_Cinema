import { Transform } from 'class-transformer';
import {
  IsEmail,
  IsNotEmpty,
  IsString,
  Length,
  MaxLength,
} from 'class-validator';
import { IsNewPassword } from './new-password.decorator';
import { Match } from './password.dto';

export class RegisterDto {
  @IsEmail({}, { message: 'Email không hợp lệ' })
  @IsNotEmpty({ message: 'Vui lòng nhập email' })
  email: string;

  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString({ message: 'Họ tên phải là chuỗi ký tự' })
  @IsNotEmpty({ message: 'Vui lòng nhập họ và tên' })
  @MaxLength(120, { message: 'Họ và tên tối đa 120 ký tự' })
  fullName: string;

  @IsString({ message: 'Mã OTP phải là chuỗi 6 chữ số' })
  @Length(6, 6, { message: 'Mã OTP phải gồm đúng 6 ký tự' })
  otp: string;

  @IsNewPassword()
  password: string;

  @IsString({ message: 'Mật khẩu xác nhận phải là chuỗi ký tự' })
  @IsNotEmpty({ message: 'Vui lòng xác nhận mật khẩu' })
  @Match('password', { message: 'Mật khẩu xác nhận không khớp' })
  confirmPassword: string;
}
