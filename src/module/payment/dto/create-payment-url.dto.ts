import { Transform, Type } from 'class-transformer';
import {
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsOptional,
  Matches,
  Min,
} from 'class-validator';
import { EPaymentMethod } from '../enums/payment.enum';

export class CreatePaymentUrlDto {
  @Type(() => Number)
  @IsInt({ message: 'ID đơn đặt vé phải là số nguyên' })
  @Min(1, { message: 'ID đơn đặt vé không hợp lệ' })
  bookingId: number;

  @IsEnum(EPaymentMethod, { message: 'Phương thức thanh toán không hợp lệ' })
  @IsNotEmpty({ message: 'Vui lòng chọn phương thức thanh toán' })
  method: EPaymentMethod;

  // Bắt buộc khi quầy nhận chuyển khoản hoặc quẹt thẻ
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toUpperCase() : value,
  )
  @Matches(/^[A-Z0-9-]{4,50}$/, {
    message: 'Mã giao dịch gồm 4 đến 50 chữ cái, chữ số hoặc dấu gạch ngang',
  })
  referenceCode?: string;
}
