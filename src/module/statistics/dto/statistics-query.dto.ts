import { Type } from 'class-transformer';
import { IsDateString, IsEnum, IsInt, IsOptional, Min } from 'class-validator';
import { PaginationQueryDto } from '../../../core/dto/pagination-query.dto';

export enum ERevenueTimeFrame {
  DAY = 'day',
  WEEK = 'week',
  MONTH = 'month',
  YEAR = 'year',
}

export class GetRevenueQueryDto {
  @IsOptional()
  @IsEnum(ERevenueTimeFrame, {
    message: 'Khung thời gian thống kê chỉ hỗ trợ day, week, month hoặc year',
  })
  timeFrame: ERevenueTimeFrame = ERevenueTimeFrame.MONTH;

  @IsOptional()
  @IsDateString({}, { message: 'Ngày bắt đầu không đúng định dạng' })
  startDate?: string;

  @IsOptional()
  @IsDateString({}, { message: 'Ngày kết thúc không đúng định dạng' })
  endDate?: string;
}

export class GetSalesReportQueryDto {
  @IsDateString({}, { message: 'Ngày bắt đầu không đúng định dạng' })
  startDate: string;

  @IsDateString({}, { message: 'Ngày kết thúc không đúng định dạng' })
  endDate: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'Rạp không hợp lệ' })
  @Min(1, { message: 'Rạp không hợp lệ' })
  cinemaId?: number;
}

export class GetMoviePerformanceQueryDto extends PaginationQueryDto {}
