import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { ResetPasswordDto } from './password.dto';

describe('quy tắc mật khẩu mới', () => {
  const isAccepted = (password: string) =>
    validateSync(
      plainToInstance(ResetPasswordDto, {
        email: 'a@b.com',
        otp: '123456',
        newPassword: password,
        confirmPassword: password,
      }),
    ).length === 0;

  it.each(['abc12345', 'mậtkhẩu1', 'có dấu cách 9'])('nhận %s', (password) =>
    expect(isAccepted(password)).toBe(true),
  );

  it.each(['abc1234', 'abcdefgh', '12345678', `a1${'x'.repeat(71)}`])(
    'từ chối %s',
    (password) => expect(isAccepted(password)).toBe(false),
  );
});
