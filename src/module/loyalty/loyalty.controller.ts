import { Controller, Get, Query, Req, UseGuards } from '@nestjs/common';
import { ApiResponse } from '../../core/dto/ApiResponse.dto';
import { PaginationQueryDto } from '../../core/dto/pagination-query.dto';
import { JwtAuthGuard } from '../../core/security/jwt/jwt-auth.guard';
import type { IAuthenticatedRequest } from '../../core/security/jwt/jwt-payload.interface';
import {
  ILoyaltyInfoResponse,
  IPointHistoryItem,
  LoyaltyService,
} from './loyalty.service';

@Controller('loyalty')
@UseGuards(JwtAuthGuard)
export class LoyaltyController {
  constructor(private readonly loyaltyService: LoyaltyService) {}

  @Get('me')
  async getInfo(
    @Req() req: IAuthenticatedRequest,
  ): Promise<ApiResponse<ILoyaltyInfoResponse>> {
    return this.loyaltyService.getInfo(req.user.id);
  }

  @Get('points')
  async getPointHistory(
    @Req() req: IAuthenticatedRequest,
    @Query() query: PaginationQueryDto,
  ): Promise<ApiResponse<IPointHistoryItem[]>> {
    return this.loyaltyService.getPointHistory(req.user.id, query);
  }
}
