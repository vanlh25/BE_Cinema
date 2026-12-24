import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { ApiResponse } from '../../core/dto/ApiResponse.dto';
import { CustomException } from '../../core/exceptions/custom.exception';
import { OptionalJwtAuthGuard } from '../../core/security/jwt/optional-jwt-auth.guard';
import type { IOptionalAuthenticatedRequest } from '../../core/security/jwt/jwt-payload.interface';
import { AiAdvisorService, IAdvisorReply } from './ai-advisor.service';
import { ChatRequestDto } from './dto/chat.dto';

@Controller('ai-advisor')
export class AiAdvisorController {
  constructor(private readonly aiAdvisorService: AiAdvisorService) {}

  // Khách vãng lai cũng hỏi được, giới hạn lượt theo người hỏi nằm trong service
  @Post('chat')
  @UseGuards(OptionalJwtAuthGuard)
  @Throttle({ default: { limit: 15, ttl: 60000 } })
  @HttpCode(HttpStatus.OK)
  async chat(
    @Req() req: IOptionalAuthenticatedRequest,
    @Body() dto: ChatRequestDto,
  ): Promise<ApiResponse<IAdvisorReply>> {
    // Có token nhưng hết hạn thì trả 401 để Frontend làm mới phiên, không tính nhầm thành khách
    if (!req.user && req.headers.authorization) {
      throw new CustomException(
        HttpStatus.UNAUTHORIZED,
        'UNAUTHORIZED',
        'Phiên đăng nhập đã hết hạn.',
      );
    }

    return this.aiAdvisorService.chat(
      { userId: req.user?.id, ip: req.ip ?? 'unknown' },
      dto,
    );
  }
}
