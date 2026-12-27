import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsDateString,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { PaginationQueryDto } from '../../../core/dto/pagination-query.dto';
import { EAudienceType } from '../../pricing/enums/pricing.enum';
import { EBookingStatus } from '../enums/booking.enum';
import { GuestInfoDto } from './guest-info.dto';

export const MAX_SEATS_PER_BOOKING = 8;
export const MAX_CONCESSION_ITEMS = 20;
export const MAX_QUANTITY_PER_CONCESSION = 20;

export class GetBookingsQueryDto extends PaginationQueryDto {
  // Mã đơn, email hoặc số điện thoại
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString({ message: 'Từ khóa tìm kiếm phải là chuỗi ký tự' })
  @MaxLength(100, { message: 'Từ khóa tìm kiếm tối đa 100 ký tự' })
  search?: string;

  @IsOptional()
  @IsEnum(EBookingStatus, { message: 'Trạng thái đơn không hợp lệ' })
  status?: EBookingStatus;

  // Ngày đặt theo giờ Việt Nam, dạng YYYY-MM-DD
  @IsOptional()
  @IsDateString({}, { message: 'Ngày đặt không đúng định dạng' })
  date?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'Rạp không hợp lệ' })
  @Min(1, { message: 'Rạp không hợp lệ' })
  cinemaId?: number;
}

export class HoldSeatsDto {
  @Type(() => Number)
  @IsInt({ message: 'ID suất chiếu phải là số nguyên' })
  @Min(1, { message: 'ID suất chiếu không hợp lệ' })
  showtimeId: number;

  @IsArray({ message: 'Danh sách ghế phải là mảng' })
  @ArrayMinSize(1, { message: 'Vui lòng chọn ít nhất 1 ghế' })
  @ArrayMaxSize(MAX_SEATS_PER_BOOKING, {
    message: `Chỉ được giữ tối đa ${MAX_SEATS_PER_BOOKING} ghế mỗi lần đặt`,
  })
  @ArrayUnique({ message: 'Danh sách ghế không được chứa phần tử trùng lặp' })
  @Type(() => Number)
  @IsInt({ each: true, message: 'Mỗi ID ghế phải là số nguyên' })
  @Min(1, { each: true, message: 'ID ghế phải lớn hơn 0' })
  seatIds: number[];

  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'ID khách hàng phải là số nguyên' })
  @Min(1, { message: 'ID khách hàng không hợp lệ' })
  customerId?: number;
}

export class ReleaseSeatsDto {
  @Type(() => Number)
  @IsInt({ message: 'ID suất chiếu phải là số nguyên' })
  @Min(1, { message: 'ID suất chiếu không hợp lệ' })
  showtimeId: number;

  @IsArray({ message: 'Danh sách ghế phải là mảng' })
  @ArrayMinSize(1, { message: 'Vui lòng chọn ít nhất 1 ghế để nhả' })
  @ArrayMaxSize(MAX_SEATS_PER_BOOKING, {
    message: `Chỉ được nhả tối đa ${MAX_SEATS_PER_BOOKING} ghế mỗi lần`,
  })
  @ArrayUnique({ message: 'Danh sách ghế không được trùng lặp' })
  @Type(() => Number)
  @IsInt({ each: true, message: 'Mỗi ID ghế phải là số nguyên' })
  @Min(1, { each: true, message: 'ID ghế phải lớn hơn 0' })
  seatIds: number[];
}

export class ConcessionItemDto {
  @Type(() => Number)
  @IsInt({ message: 'ID sản phẩm phải là số nguyên' })
  @Min(1, { message: 'ID sản phẩm không hợp lệ' })
  productId: number;

  @Type(() => Number)
  @IsInt({ message: 'Số lượng sản phẩm phải là số nguyên' })
  @Min(1, { message: 'Số lượng tối thiểu là 1' })
  @Max(MAX_QUANTITY_PER_CONCESSION, {
    message: `Số lượng mỗi sản phẩm tối đa là ${MAX_QUANTITY_PER_CONCESSION}`,
  })
  quantity: number;
}

export class SeatAudienceDto {
  @Type(() => Number)
  @IsInt({ message: 'ID ghế phải là số nguyên' })
  @Min(1, { message: 'ID ghế phải lớn hơn 0' })
  seatId: number;

  @IsEnum(EAudienceType, { message: 'Loại vé không hợp lệ' })
  audienceType: EAudienceType;
}

export class CreateBookingDto {
  @Type(() => Number)
  @IsInt({ message: 'ID suất chiếu phải là số nguyên' })
  @Min(1, { message: 'ID suất chiếu không hợp lệ' })
  showtimeId: number;

  @IsArray({ message: 'Danh sách ghế phải là mảng' })
  @ArrayMinSize(1, { message: 'Vui lòng chọn ít nhất 1 ghế' })
  @ArrayMaxSize(MAX_SEATS_PER_BOOKING, {
    message: `Chỉ được đặt tối đa ${MAX_SEATS_PER_BOOKING} ghế mỗi đơn`,
  })
  @ArrayUnique({ message: 'Danh sách ghế không được chứa phần tử trùng lặp' })
  @Type(() => Number)
  @IsInt({ each: true, message: 'Mỗi ID ghế phải là số nguyên' })
  @Min(1, { each: true, message: 'ID ghế phải lớn hơn 0' })
  seatIds: number[];

  // Loại vé của từng ghế; ghế không có trong danh sách là vé người lớn
  @IsOptional()
  @IsArray({ message: 'Danh sách loại vé phải là mảng' })
  @ArrayMaxSize(MAX_SEATS_PER_BOOKING, {
    message: `Chỉ được đặt tối đa ${MAX_SEATS_PER_BOOKING} ghế mỗi đơn`,
  })
  @ArrayUnique((item: SeatAudienceDto) => item?.seatId, {
    message: 'Mỗi ghế chỉ có một loại vé',
  })
  @ValidateNested({ each: true })
  @Type(() => SeatAudienceDto)
  audiences?: SeatAudienceDto[];

  @IsOptional()
  @IsArray({ message: 'Danh sách bắp nước phải là mảng' })
  @ArrayMaxSize(MAX_CONCESSION_ITEMS, {
    message: `Chỉ được chọn tối đa ${MAX_CONCESSION_ITEMS} loại bắp nước`,
  })
  @ValidateNested({ each: true })
  @Type(() => ConcessionItemDto)
  concessions?: ConcessionItemDto[];

  @IsOptional()
  @IsString({ message: 'Mã khuyến mãi phải là chuỗi ký tự' })
  @MaxLength(50, { message: 'Mã khuyến mãi tối đa 50 ký tự' })
  promotionCode?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'Số điểm sử dụng phải là số nguyên' })
  @Min(0, { message: 'Số điểm sử dụng không được âm' })
  pointsToUse?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'ID combo đổi điểm phải là số nguyên' })
  @Min(1, { message: 'ID combo đổi điểm không hợp lệ' })
  redeemConcessionId?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'ID khách hàng phải là số nguyên' })
  @Min(1, { message: 'ID khách hàng không hợp lệ' })
  customerId?: number;

  // Chỉ dùng khi người mua không đăng nhập
  @IsOptional()
  @ValidateNested()
  @Type(() => GuestInfoDto)
  guest?: GuestInfoDto;
}

export class ClaimGuestHoldDto {
  @Type(() => Number)
  @IsInt({ message: 'ID suất chiếu phải là số nguyên' })
  @Min(1, { message: 'ID suất chiếu không hợp lệ' })
  showtimeId: number;
}
