import {
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseIntPipe,
  Patch,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiResponse } from '../../core/dto/ApiResponse.dto';
import { PaginationQueryDto } from '../../core/dto/pagination-query.dto';
import { JwtAuthGuard } from '../../core/security/jwt/jwt-auth.guard';
import type { IAuthenticatedRequest } from '../../core/security/jwt/jwt-payload.interface';
import { Notification } from './entities/notification.entity';
import { NotificationService } from './notification.service';

@Controller('notifications')
export class NotificationController {
  constructor(private readonly notificationService: NotificationService) {}

  @Get()
  @UseGuards(JwtAuthGuard)
  @HttpCode(HttpStatus.OK)
  async getUserNotifications(
    @Req() req: IAuthenticatedRequest,
    @Query() query: PaginationQueryDto,
  ): Promise<ApiResponse<Notification[]>> {
    return this.notificationService.getUserNotifications(req.user.id, query);
  }

  @Get('unread-count')
  @UseGuards(JwtAuthGuard)
  @HttpCode(HttpStatus.OK)
  async getUnreadCount(
    @Req() req: IAuthenticatedRequest,
  ): Promise<ApiResponse<{ count: number }>> {
    return this.notificationService.getUnreadCount(req.user.id);
  }

  @Patch('read-all')
  @UseGuards(JwtAuthGuard)
  @HttpCode(HttpStatus.OK)
  async markAllAsRead(
    @Req() req: IAuthenticatedRequest,
  ): Promise<ApiResponse<null>> {
    return this.notificationService.markAllAsRead(req.user.id);
  }

  @Patch(':id/read')
  @UseGuards(JwtAuthGuard)
  @HttpCode(HttpStatus.OK)
  async markAsRead(
    @Req() req: IAuthenticatedRequest,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<ApiResponse<null>> {
    return this.notificationService.markAsRead(req.user.id, id);
  }
}
