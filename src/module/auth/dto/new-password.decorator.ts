import { applyDecorators } from '@nestjs/common';
import { IsString, Matches, MaxLength, MinLength } from 'class-validator';

const MIN_PASSWORD_LENGTH = 8;
// bcrypt chỉ băm 72 byte đầu, phần dài hơn bị bỏ qua nên không nhận
const MAX_PASSWORD_LENGTH = 72;
const LETTER_AND_DIGIT_PATTERN = /^(?=.*\p{L})(?=.*\d).*$/su;

/** Quy tắc chung cho mọi nơi đặt mật khẩu mới. Mật khẩu cũ ngắn hơn vẫn đăng nhập được. */
export function IsNewPassword(): PropertyDecorator {
  return applyDecorators(
    IsString({ message: 'Mật khẩu phải là chuỗi ký tự' }),
    MinLength(MIN_PASSWORD_LENGTH, { message: 'Mật khẩu tối thiểu 8 ký tự' }),
    MaxLength(MAX_PASSWORD_LENGTH, { message: 'Mật khẩu tối đa 72 ký tự' }),
    Matches(LETTER_AND_DIGIT_PATTERN, {
      message: 'Mật khẩu phải có cả chữ và số',
    }),
  );
}
