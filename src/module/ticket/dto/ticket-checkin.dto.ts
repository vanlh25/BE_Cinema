import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  MaxLength,
  Min,
} from 'class-validator';
import { PaginationQueryDto } from '../../../core/dto/pagination-query.dto';

export class CheckInTicketDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'ID rạp chiếu phải là số nguyên' })
  @Min(1, { message: 'ID rạp chiếu không hợp lệ' })
  cinemaId?: number;

  // Nhân viên đã xem thẻ hoặc giấy tờ của khách dùng vé học sinh, trẻ em
  @IsOptional()
  @IsBoolean({ message: 'Xác nhận giấy tờ không hợp lệ' })
  isIdChecked?: boolean;
}

export class GetCheckInHistoryQueryDto extends PaginationQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'ID suất chiếu phải là số nguyên' })
  @Min(1, { message: 'ID suất chiếu không hợp lệ' })
  showtimeId?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'ID rạp chiếu phải là số nguyên' })
  @Min(1, { message: 'ID rạp chiếu không hợp lệ' })
  cinemaId?: number;

  @IsOptional()
  @IsString({ message: 'Mã đơn đặt vé phải là chuỗi ký tự' })
  @MaxLength(50, { message: 'Mã đơn đặt vé tối đa 50 ký tự' })
  bookingCode?: string;

  @IsOptional()
  @Transform(({ value }: { value: unknown }) => {
    if (value === 'true' || value === true) return true;
    if (value === 'false' || value === false) return false;
    return undefined;
  })
  @IsBoolean()
  isCheckedIn?: boolean;
}
