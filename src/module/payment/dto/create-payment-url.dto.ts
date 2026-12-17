import { Type } from 'class-transformer';
import { IsEnum, IsInt, IsNotEmpty, Min } from 'class-validator';
import { EPaymentMethod } from '../enums/payment.enum';

export class CreatePaymentUrlDto {
  @Type(() => Number)
  @IsInt({ message: 'ID đơn đặt vé phải là số nguyên' })
  @Min(1, { message: 'ID đơn đặt vé không hợp lệ' })
  bookingId: number;

  @IsEnum(EPaymentMethod, { message: 'Phương thức thanh toán không hợp lệ' })
  @IsNotEmpty({ message: 'Vui lòng chọn phương thức thanh toán' })
  method: EPaymentMethod;
}
