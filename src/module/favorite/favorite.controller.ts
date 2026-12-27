import {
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
import { ApiResponse } from '../../core/dto/ApiResponse.dto';
import { PaginationQueryDto } from '../../core/dto/pagination-query.dto';
import { JwtAuthGuard } from '../../core/security/jwt/jwt-auth.guard';
import type { IAuthenticatedRequest } from '../../core/security/jwt/jwt-payload.interface';
import { FavoriteService, IFavoriteMovieItem } from './favorite.service';

@Controller('favorites')
@UseGuards(JwtAuthGuard)
export class FavoriteController {
  constructor(private readonly favoriteService: FavoriteService) {}

  @Get()
  async getFavorites(
    @Req() req: IAuthenticatedRequest,
    @Query() query: PaginationQueryDto,
  ): Promise<ApiResponse<IFavoriteMovieItem[]>> {
    return this.favoriteService.getFavorites(req.user.id, query);
  }

  @Get('ids')
  async getFavoriteIds(
    @Req() req: IAuthenticatedRequest,
  ): Promise<ApiResponse<number[]>> {
    return this.favoriteService.getFavoriteIds(req.user.id);
  }

  @Put(':movieId')
  async addFavorite(
    @Req() req: IAuthenticatedRequest,
    @Param('movieId', ParseIntPipe) movieId: number,
  ): Promise<ApiResponse<null>> {
    return this.favoriteService.addFavorite(req.user.id, movieId);
  }

  @Delete(':movieId')
  async removeFavorite(
    @Req() req: IAuthenticatedRequest,
    @Param('movieId', ParseIntPipe) movieId: number,
  ): Promise<ApiResponse<null>> {
    return this.favoriteService.removeFavorite(req.user.id, movieId);
  }
}
