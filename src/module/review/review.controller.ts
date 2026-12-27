import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { ApiResponse } from '../../core/dto/ApiResponse.dto';
import { PaginationQueryDto } from '../../core/dto/pagination-query.dto';
import { JwtAuthGuard } from '../../core/security/jwt/jwt-auth.guard';
import type { IAuthenticatedRequest } from '../../core/security/jwt/jwt-payload.interface';
import { Roles } from '../../core/security/roles/roles.decorator';
import { RolesGuard } from '../../core/security/roles/roles.guard';
import { EUserRole } from '../users/enums/user.enum';
import {
  GetAdminReviewsQueryDto,
  SaveReviewDto,
  SetReviewHiddenDto,
} from './dto/review.dto';
import {
  IAdminReviewItem,
  IMovieReviewsResponse,
  IMyReviewResponse,
  ReviewService,
} from './review.service';

@Controller('reviews')
export class ReviewController {
  constructor(private readonly reviewService: ReviewService) {}

  @Get()
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(EUserRole.ADMIN)
  async getAdminReviews(
    @Query() query: GetAdminReviewsQueryDto,
  ): Promise<ApiResponse<IAdminReviewItem[]>> {
    return this.reviewService.getAdminReviews(query);
  }

  @Get('movies/:movieId')
  async getMovieReviews(
    @Param('movieId', ParseIntPipe) movieId: number,
    @Query() query: PaginationQueryDto,
  ): Promise<ApiResponse<IMovieReviewsResponse>> {
    return this.reviewService.getMovieReviews(movieId, query);
  }

  @Get('movies/:movieId/mine')
  @UseGuards(JwtAuthGuard)
  async getMyReview(
    @Req() req: IAuthenticatedRequest,
    @Param('movieId', ParseIntPipe) movieId: number,
  ): Promise<ApiResponse<IMyReviewResponse>> {
    return this.reviewService.getMyReview(req.user.id, movieId);
  }

  @Put('movies/:movieId/mine')
  @UseGuards(JwtAuthGuard)
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  async saveReview(
    @Req() req: IAuthenticatedRequest,
    @Param('movieId', ParseIntPipe) movieId: number,
    @Body() dto: SaveReviewDto,
  ): Promise<ApiResponse<null>> {
    return this.reviewService.saveReview(req.user.id, movieId, dto);
  }

  @Delete('movies/:movieId/mine')
  @UseGuards(JwtAuthGuard)
  async deleteMyReview(
    @Req() req: IAuthenticatedRequest,
    @Param('movieId', ParseIntPipe) movieId: number,
  ): Promise<ApiResponse<null>> {
    return this.reviewService.deleteMyReview(req.user.id, movieId);
  }

  @Put(':id/hidden')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(EUserRole.ADMIN)
  async setHidden(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: SetReviewHiddenDto,
  ): Promise<ApiResponse<null>> {
    return this.reviewService.setHidden(id, dto.isHidden);
  }
}
