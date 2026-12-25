import { Transform } from 'class-transformer';
import { IsEnum, IsNotEmpty, IsString, MaxLength } from 'class-validator';
import { EScheduleAction } from '../enums/payment.enum';

const trim = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim() : value;

/** Hai thông tin phải khớp cùng lúc để mở đơn của khách không tài khoản. */
export class LookupGuestOrderDto {
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toUpperCase() : value,
  )
  @IsString({ message: 'Mã đơn phải là chuỗi ký tự' })
  @IsNotEmpty({ message: 'Vui lòng nhập mã đơn' })
  @MaxLength(50, { message: 'Mã đơn không hợp lệ' })
  bookingCode: string;

  @Transform(trim)
  @IsString({ message: 'Email hoặc số điện thoại phải là chuỗi ký tự' })
  @IsNotEmpty({ message: 'Vui lòng nhập email hoặc số điện thoại' })
  @MaxLength(255, { message: 'Email hoặc số điện thoại không hợp lệ' })
  contact: string;
}

export class GuestScheduleChoiceDto extends LookupGuestOrderDto {
  @IsEnum(EScheduleAction, { message: 'Lựa chọn không hợp lệ' })
  action: EScheduleAction;
}
