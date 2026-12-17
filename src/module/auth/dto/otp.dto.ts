import { IsEmail, IsEnum, IsNotEmpty } from 'class-validator';
import { EOtpPurpose } from '../enums/otp.enum';

export class SendOtpDto {
  @IsEmail({}, { message: 'Email không hợp lệ' })
  @IsNotEmpty({ message: 'Vui lòng nhập email' })
  email: string;

  @IsEnum(EOtpPurpose, { message: 'Mục đích gửi OTP không hợp lệ' })
  purpose: EOtpPurpose;
}
