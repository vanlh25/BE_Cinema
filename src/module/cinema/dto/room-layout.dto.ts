import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsEnum,
  IsInt,
  IsOptional,
  Matches,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';
import { ESeatType } from '../enums/cinema.enum';
import { MAX_LAYOUT_COLUMNS, MAX_LAYOUT_ROWS } from '../utils/seat-layout';

export const MAX_LAYOUT_SEATS = 600;
const MAX_SEAT_NUMBER = 99;

export class LayoutSeatDto {
  // Có ID là ghế đang có trong phòng, không có là ghế mới thêm
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'ID ghế phải là số nguyên' })
  @Min(1, { message: 'ID ghế không hợp lệ' })
  id?: number;

  @Matches(/^[A-Z]$/, {
    message: 'Tên hàng ghế phải là một chữ cái từ A đến Z',
  })
  row: string;

  @Type(() => Number)
  @IsInt({ message: 'Số ghế phải là số nguyên' })
  @Min(1, { message: 'Số ghế phải lớn hơn 0' })
  @Max(MAX_SEAT_NUMBER, { message: `Số ghế tối đa là ${MAX_SEAT_NUMBER}` })
  number: number;

  @IsEnum(ESeatType, { message: 'Loại ghế không hợp lệ' })
  seatType: ESeatType;

  @Type(() => Number)
  @IsInt({ message: 'Vị trí hàng phải là số nguyên' })
  @Min(1, { message: 'Vị trí hàng không hợp lệ' })
  @Max(MAX_LAYOUT_ROWS, { message: `Sơ đồ tối đa ${MAX_LAYOUT_ROWS} hàng` })
  gridRow: number;

  @Type(() => Number)
  @IsInt({ message: 'Vị trí cột phải là số nguyên' })
  @Min(1, { message: 'Vị trí cột không hợp lệ' })
  @Max(MAX_LAYOUT_COLUMNS, {
    message: `Sơ đồ tối đa ${MAX_LAYOUT_COLUMNS} cột`,
  })
  gridColumn: number;
}

export class UpdateRoomLayoutDto {
  @IsArray({ message: 'Sơ đồ ghế phải là mảng' })
  @ArrayMinSize(1, { message: 'Phòng cần ít nhất một ghế' })
  @ArrayMaxSize(MAX_LAYOUT_SEATS, {
    message: `Mỗi phòng tối đa ${MAX_LAYOUT_SEATS} ghế`,
  })
  @ValidateNested({ each: true })
  @Type(() => LayoutSeatDto)
  seats: LayoutSeatDto[];
}
