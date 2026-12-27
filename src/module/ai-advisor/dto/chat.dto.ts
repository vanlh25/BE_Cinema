import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsEnum,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import {
  MAX_HISTORY_CONTENT_LENGTH,
  MAX_HISTORY_ITEMS,
  MAX_MESSAGE_LENGTH,
} from '../ai-advisor.constants';

export enum EChatRole {
  USER = 'user',
  ASSISTANT = 'assistant',
}

export class ChatHistoryItemDto {
  @IsEnum(EChatRole)
  role: EChatRole;

  @IsString()
  @IsNotEmpty()
  @MaxLength(MAX_HISTORY_CONTENT_LENGTH)
  content: string;
}

export class ChatRequestDto {
  @IsString()
  @IsNotEmpty({ message: 'Vui lòng nhập câu hỏi.' })
  @MaxLength(MAX_MESSAGE_LENGTH, { message: 'Câu hỏi quá dài.' })
  message: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_HISTORY_ITEMS)
  @ValidateNested({ each: true })
  @Type(() => ChatHistoryItemDto)
  history?: ChatHistoryItemDto[];
}
