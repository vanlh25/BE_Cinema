import { Transform } from 'class-transformer';
import {
  IsEnum,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import { PaginationQueryDto } from '../../../core/dto/pagination-query.dto';
import {
  EPaymentMethod,
  ERefundReason,
  ERefundStatus,
  EScheduleAction,
} from '../enums/payment.enum';

const trim = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim() : value;

export class GetRefundsQueryDto extends PaginationQueryDto {
  @IsOptional()
  @IsEnum(ERefundStatus, { message: 'Trạng thái hoàn tiền không hợp lệ' })
  status?: ERefundStatus;

  @IsOptional()
  @IsEnum(ERefundReason, { message: 'Lý do hoàn tiền không hợp lệ' })
  reason?: ERefundReason;

  @IsOptional()
  @IsEnum(EPaymentMethod, { message: 'Phương thức thanh toán không hợp lệ' })
  method?: EPaymentMethod;

  // Mã đơn, email hoặc tên khách
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(100)
  search?: string;
}

export class CompleteRefundDto {
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Vui lòng nhập mã giao dịch hoàn tiền' })
  @MaxLength(100)
  refundCode: string;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(500)
  note?: string;
}

export class ScheduleChoiceDto {
  @IsEnum(EScheduleAction, { message: 'Lựa chọn không hợp lệ' })
  action: EScheduleAction;
}
