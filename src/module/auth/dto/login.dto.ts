import { IsEmail, IsNotEmpty, IsString, MaxLength } from 'class-validator';

const MAX_GOOGLE_CREDENTIAL_LENGTH = 4096;

export class GoogleLoginDto {
  // Mã do nút Đăng nhập Google trả về, máy chủ tự kiểm chữ ký
  @IsString({ message: 'Thông tin đăng nhập Google không hợp lệ' })
  @IsNotEmpty({ message: 'Thông tin đăng nhập Google không hợp lệ' })
  @MaxLength(MAX_GOOGLE_CREDENTIAL_LENGTH, {
    message: 'Thông tin đăng nhập Google không hợp lệ',
  })
  credential: string;
}

export class LoginDto {
  @IsEmail({}, { message: 'Email không hợp lệ' })
  @IsNotEmpty({ message: 'Vui lòng nhập email' })
  email: string;

  @IsString({ message: 'Mật khẩu phải là chuỗi ký tự' })
  @IsNotEmpty({ message: 'Vui lòng nhập mật khẩu' })
  password: string;
}
