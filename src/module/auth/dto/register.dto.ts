import {
  IsEmail,
  IsNotEmpty,
  IsString,
  Length,
  MinLength,
} from 'class-validator';
import { Match } from './password.dto';

export class RegisterDto {
  @IsEmail({}, { message: 'Email không hợp lệ' })
  @IsNotEmpty({ message: 'Vui lòng nhập email' })
  email: string;

  @IsString({ message: 'Mã OTP phải là chuỗi 6 chữ số' })
  @Length(6, 6, { message: 'Mã OTP phải gồm đúng 6 ký tự' })
  otp: string;

  @IsString({ message: 'Mật khẩu phải là chuỗi ký tự' })
  @MinLength(6, { message: 'Mật khẩu tối thiểu 6 ký tự' })
  password: string;

  @IsString({ message: 'Mật khẩu xác nhận phải là chuỗi ký tự' })
  @IsNotEmpty({ message: 'Vui lòng xác nhận mật khẩu' })
  @Match('password', { message: 'Mật khẩu xác nhận không khớp' })
  confirmPassword: string;
}
