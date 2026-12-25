import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { limitByClient } from '../../core/security/throttler/client-limit';
import { ApiResponse } from '../../core/dto/ApiResponse.dto';
import { CustomException } from '../../core/exceptions/custom.exception';
import { OptionalJwtAuthGuard } from '../../core/security/jwt/optional-jwt-auth.guard';
import { JwtAuthGuard } from '../../core/security/jwt/jwt-auth.guard';
import type {
  IAuthenticatedRequest,
  IOptionalAuthenticatedRequest,
} from '../../core/security/jwt/jwt-payload.interface';
import { AiAdvisorService } from './ai-advisor.service';
import { IAdvisorReply, ISavedChat } from './ai-advisor.types';
import { ChatHistoryService } from './chat-history.service';
import { ChatRequestDto } from './dto/chat.dto';

@Controller('ai-advisor')
export class AiAdvisorController {
  constructor(
    private readonly aiAdvisorService: AiAdvisorService,
    private readonly chatHistory: ChatHistoryService,
  ) {}

  @Get('conversation')
  @UseGuards(JwtAuthGuard)
  async getConversation(
    @Req() req: IAuthenticatedRequest,
  ): Promise<ApiResponse<ISavedChat>> {
    return new ApiResponse(
      true,
      'Lấy cuộc trò chuyện thành công',
      await this.chatHistory.getChat(req.user.id),
    );
  }

  // Lượt hỏi trong ngày đếm riêng ở Redis nên xóa chat không được cộng thêm lượt
  @Delete('conversation')
  @UseGuards(JwtAuthGuard)
  async clearConversation(
    @Req() req: IAuthenticatedRequest,
  ): Promise<ApiResponse<null>> {
    await this.chatHistory.clearChat(req.user.id);
    return new ApiResponse(true, 'Đã xóa cuộc trò chuyện', null);
  }

  // Khách vãng lai cũng hỏi được, giới hạn lượt theo người hỏi nằm trong service
  @Post('chat')
  @UseGuards(OptionalJwtAuthGuard)
  @Throttle({ default: { limit: limitByClient(15, 30), ttl: 60000 } })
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
