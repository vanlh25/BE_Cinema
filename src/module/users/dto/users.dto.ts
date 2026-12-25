import { Transform } from 'class-transformer';
import {
  IsDateString,
  IsEmail,
  IsEnum,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  ValidateIf,
  IsInt,
  Min,
} from 'class-validator';
import { PaginationQueryDto } from '../../../core/dto/pagination-query.dto';
import { EUserGender, EUserRole, EUserStatus } from '../enums/user.enum';

const PHONE_REGEX = /^[0-9+\-\s]{8,15}$/;

export class GetUsersQueryDto extends PaginationQueryDto {
  @IsOptional()
  @IsEnum(EUserRole, { message: 'Vai trò lọc không hợp lệ' })
  role?: EUserRole;

  @IsOptional()
  @IsEnum(EUserStatus, { message: 'Trạng thái lọc không hợp lệ' })
  status?: EUserStatus;

  @IsOptional()
  @IsString({ message: 'Từ khóa tìm kiếm phải là chuỗi ký tự' })
  @MaxLength(100, { message: 'Từ khóa tìm kiếm tối đa 100 ký tự' })
  keyword?: string;
}

export class SearchUsersQueryDto {
  @IsOptional()
  @IsString({ message: 'Từ khóa tìm kiếm phải là chuỗi ký tự' })
  @MaxLength(100, { message: 'Từ khóa tìm kiếm tối đa 100 ký tự' })
  keyword?: string;
}

export class UpdateUserStatusDto {
  @IsEnum(EUserStatus, { message: 'Trạng thái tài khoản không hợp lệ' })
  status: EUserStatus;
}

export class UpdateUserRoleDto {
  @IsIn([EUserRole.CUSTOMER, EUserRole.STAFF], {
    message: 'Chỉ cho phép phân quyền giữa Khách hàng và Nhân viên',
  })
  role: EUserRole.CUSTOMER | EUserRole.STAFF;
}

export class CreateStaffDto {
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString({ message: 'Họ tên phải là chuỗi ký tự' })
  @IsNotEmpty({ message: 'Vui lòng nhập họ và tên' })
  @MaxLength(120, { message: 'Họ và tên tối đa 120 ký tự' })
  fullName: string;

  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value,
  )
  @IsEmail({}, { message: 'Email không hợp lệ' })
  @MaxLength(120, { message: 'Email tối đa 120 ký tự' })
  email: string;

  @IsOptional()
  @Matches(PHONE_REGEX, { message: 'Số điện thoại không đúng định dạng' })
  phone?: string;

  @IsInt({ message: 'Vui lòng chọn rạp phụ trách' })
  @Min(1, { message: 'Vui lòng chọn rạp phụ trách' })
  cinemaId: number;
}

export class UpdateStaffCinemaDto {
  // null nghĩa là bỏ phân công
  @ValidateIf((_object, value) => value !== null)
  @IsInt({ message: 'Mã rạp không hợp lệ' })
  @Min(1, { message: 'Mã rạp không hợp lệ' })
  cinemaId: number | null;
}

export class CorrectDateOfBirthDto {
  @IsDateString({}, { message: 'Ngày sinh không đúng định dạng ngày' })
  dateOfBirth: string;
}

export class UpdateProfileDto {
  @IsString({ message: 'Họ tên phải là chuỗi ký tự' })
  @IsNotEmpty({ message: 'Vui lòng nhập họ và tên' })
  @MaxLength(120, { message: 'Họ và tên tối đa 120 ký tự' })
  @IsOptional()
  fullName?: string;

  @IsString({ message: 'Số điện thoại phải là chuỗi ký tự' })
  @Matches(PHONE_REGEX, { message: 'Số điện thoại không đúng định dạng' })
  @IsOptional()
  phone?: string | null;

  @IsEnum(EUserGender, { message: 'Giới tính không hợp lệ' })
  @IsOptional()
  gender?: EUserGender | null;

  @IsDateString({}, { message: 'Ngày sinh không đúng định dạng ngày' })
  @IsOptional()
  dateOfBirth?: string | null;
}
