import { Type } from 'class-transformer';
import {
  IsDateString,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  MaxLength,
  Min,
} from 'class-validator';
import { PaginationQueryDto } from '../../../core/dto/pagination-query.dto';
import { EAuditArea } from '../audit-actions';

export class GetAuditLogsQueryDto extends PaginationQueryDto {
  @IsOptional()
  @IsEnum(EAuditArea, { message: 'Nhóm thao tác không hợp lệ' })
  area?: EAuditArea;

  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'Người thao tác không hợp lệ' })
  @Min(1, { message: 'Người thao tác không hợp lệ' })
  actorId?: number;

  // Tìm theo tên người thao tác hoặc mã đối tượng
  @IsOptional()
  @IsString({ message: 'Từ khóa phải là chuỗi ký tự' })
  @MaxLength(100, { message: 'Từ khóa tối đa 100 ký tự' })
  keyword?: string;

  @IsOptional()
  @IsDateString({}, { message: 'Từ ngày không đúng định dạng' })
  startDate?: string;

  @IsOptional()
  @IsDateString({}, { message: 'Đến ngày không đúng định dạng' })
  endDate?: string;
}
