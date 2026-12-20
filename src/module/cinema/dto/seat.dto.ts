import { IsEnum } from 'class-validator';
import { ESeatStatus } from '../enums/cinema.enum';

// Endpoint generate-seats vẫn giữ để không đổi API.
// Body rows/columns từ client không còn dùng nữa.
export class GenerateSeatsDto {}

export class UpdateSeatStatusDto {
  @IsEnum(ESeatStatus, { message: 'Trạng thái ghế không hợp lệ' })
  status: ESeatStatus;
}
