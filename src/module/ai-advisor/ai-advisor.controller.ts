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
import { JwtAuthGuard } from '../../core/security/jwt/jwt-auth.guard';
import type { IAuthenticatedRequest } from '../../core/security/jwt/jwt-payload.interface';
import { AiAdvisorService, IAdvisorReply } from './ai-advisor.service';
import { ChatRequestDto } from './dto/chat.dto';

@Controller('ai-advisor')
export class AiAdvisorController {
  constructor(private readonly aiAdvisorService: AiAdvisorService) {}

  // Chặn theo IP ở đây, giới hạn theo tài khoản nằm trong service
  @Post('chat')
  @UseGuards(JwtAuthGuard)
  @Throttle({ default: { limit: 15, ttl: 60000 } })
  @HttpCode(HttpStatus.OK)
  async chat(
    @Req() req: IAuthenticatedRequest,
    @Body() dto: ChatRequestDto,
  ): Promise<ApiResponse<IAdvisorReply>> {
    return this.aiAdvisorService.chat(req.user.id, dto);
  }
}
