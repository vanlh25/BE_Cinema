import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsOptional,
  Min,
  ValidateNested,
} from 'class-validator';
import { ERoomType } from '../../cinema/enums/cinema.enum';
import { EDayType } from '../enums/ticket.enum';

export const MAX_BULK_TICKET_PRICES = 50;

export class CreateTicketPriceDto {
  @IsEnum(EDayType, { message: 'Loại ngày không hợp lệ' })
  @IsNotEmpty({ message: 'Vui lòng chọn loại ngày' })
  dayType: EDayType;

  @IsEnum(ERoomType, { message: 'Loại phòng chiếu không hợp lệ' })
  @IsNotEmpty({ message: 'Vui lòng chọn loại phòng chiếu' })
  roomType: ERoomType;

  @Type(() => Number)
  @IsInt({ message: 'Giá vé phải là số nguyên' })
  @Min(0, { message: 'Giá vé không được âm' })
  price: number;
}

export class UpdateTicketPriceDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'Giá vé phải là số nguyên' })
  @Min(0, { message: 'Giá vé không được âm' })
  price?: number;

  @IsOptional()
  @IsEnum(ERoomType, { message: 'Loại phòng chiếu không hợp lệ' })
  roomType?: ERoomType;

  @IsOptional()
  @IsEnum(EDayType, { message: 'Loại ngày không hợp lệ' })
  dayType?: EDayType;
}

export class TicketPriceItem {
  @IsEnum(ERoomType, { message: 'Loại phòng chiếu không hợp lệ' })
  @IsNotEmpty({ message: 'Vui lòng chọn loại phòng chiếu' })
  roomType: ERoomType;

  @IsEnum(EDayType, { message: 'Loại ngày không hợp lệ' })
  @IsNotEmpty({ message: 'Vui lòng chọn loại ngày' })
  dayType: EDayType;

  @Type(() => Number)
  @IsInt({ message: 'Giá vé phải là số nguyên' })
  @Min(0, { message: 'Giá vé không được âm' })
  price: number;
}

export class BulkCreateTicketPriceDto {
  @IsArray({ message: 'Danh sách giá vé phải là mảng' })
  @ArrayMinSize(1, { message: 'Cần tối thiểu 1 cấu hình giá vé' })
  @ArrayMaxSize(MAX_BULK_TICKET_PRICES, {
    message: `Chỉ được cấu hình tối đa ${MAX_BULK_TICKET_PRICES} mức giá mỗi lần`,
  })
  @ValidateNested({ each: true })
  @Type(() => TicketPriceItem)
  prices: TicketPriceItem[];
}
