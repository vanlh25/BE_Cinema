import {
  IsEmail,
  IsNotEmpty,
  IsString,
  Length,
  MinLength,
  registerDecorator,
  ValidationArguments,
  ValidationOptions,
} from 'class-validator';

/**
 * Custom validator so sánh giá trị trường hiện tại khớp với một trường khác trong cùng DTO.
 */
export function Match(property: string, validationOptions?: ValidationOptions) {
  return function (object: object, propertyName: string): void {
    registerDecorator({
      name: 'match',
      target: object.constructor,
      propertyName,
      options: validationOptions,
      constraints: [property],
      validator: {
        validate(value: unknown, args: ValidationArguments): boolean {
          const [relatedPropertyName] = args.constraints as [string];
          const targetObject = args.object as Record<string, unknown>;
          return value === targetObject[relatedPropertyName];
        },
      },
    });
  };
}

export class ResetPasswordDto {
  @IsEmail({}, { message: 'Email không hợp lệ' })
  @IsNotEmpty({ message: 'Vui lòng nhập email' })
  email: string;

  @IsString({ message: 'Mã OTP phải là chuỗi 6 chữ số' })
  @Length(6, 6, { message: 'Mã OTP phải gồm đúng 6 ký tự' })
  otp: string;

  @IsNotEmpty({ message: 'Vui lòng nhập mật khẩu mới' })
  @IsString({ message: 'Mật khẩu mới phải là chuỗi ký tự' })
  @MinLength(6, { message: 'Mật khẩu mới tối thiểu 6 ký tự' })
  newPassword: string;

  @IsNotEmpty({ message: 'Vui lòng nhập mật khẩu xác nhận' })
  @IsString({ message: 'Mật khẩu xác nhận phải là chuỗi ký tự' })
  @Match('newPassword', { message: 'Mật khẩu xác nhận không khớp' })
  confirmPassword: string;
}

export class ChangePasswordDto {
  @IsNotEmpty({ message: 'Vui lòng nhập mật khẩu cũ' })
  @IsString({ message: 'Mật khẩu cũ phải là chuỗi ký tự' })
  oldPassword: string;

  @IsNotEmpty({ message: 'Vui lòng nhập mật khẩu mới' })
  @IsString({ message: 'Mật khẩu mới phải là chuỗi ký tự' })
  @MinLength(6, { message: 'Mật khẩu mới tối thiểu 6 ký tự' })
  newPassword: string;

  @IsNotEmpty({ message: 'Vui lòng nhập xác nhận mật khẩu mới' })
  @IsString({ message: 'Mật khẩu xác nhận phải là chuỗi ký tự' })
  @Match('newPassword', { message: 'Mật khẩu xác nhận không khớp' })
  confirmPassword: string;
}
