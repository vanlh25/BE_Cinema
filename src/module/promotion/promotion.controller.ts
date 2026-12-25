import { IAuthenticatedRequest } from '../../core/security/jwt/jwt-payload.interface';
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseIntPipe,
  Post,
  Put,
  Query,
  UseGuards,
  Req,
} from '@nestjs/common';
import { ApiResponse } from '../../core/dto/ApiResponse.dto';
import { PaginationQueryDto } from '../../core/dto/pagination-query.dto';
import { JwtAuthGuard } from '../../core/security/jwt/jwt-auth.guard';
import { Roles } from '../../core/security/roles/roles.decorator';
import { RolesGuard } from '../../core/security/roles/roles.guard';
import { EUserRole } from '../users/enums/user.enum';
import {
  CheckPromotionDto,
  CreatePromotionDto,
  UpdatePromotionDto,
} from './dto/promotion.dto';
import { Promotion } from './entities/promotion.entity';
import {
  ICheckedPromotionResponse,
  IPersonalPromotionResponse,
  IPublicPromotionResponse,
  PromotionService,
} from './promotion.service';

@Controller('promotions')
export class PromotionController {
  constructor(private readonly promotionService: PromotionService) {}

  @Post()
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(EUserRole.ADMIN)
  @HttpCode(HttpStatus.CREATED)
  async create(
    @Body() dto: CreatePromotionDto,
  ): Promise<ApiResponse<Promotion>> {
    return this.promotionService.create(dto);
  }

  @Get()
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(EUserRole.ADMIN, EUserRole.STAFF)
  @HttpCode(HttpStatus.OK)
  async findAll(
    @Query() query: PaginationQueryDto,
  ): Promise<ApiResponse<Promotion[]>> {
    return this.promotionService.findAll(query);
  }

  @Get('public')
  @HttpCode(HttpStatus.OK)
  async findPublicActive(
    @Query() query: PaginationQueryDto,
  ): Promise<ApiResponse<IPublicPromotionResponse[]>> {
    return this.promotionService.findPublicActive(query);
  }

  @Get('mine')
  @UseGuards(JwtAuthGuard)
  @HttpCode(HttpStatus.OK)
  async findMine(
    @Req() req: IAuthenticatedRequest,
  ): Promise<ApiResponse<IPersonalPromotionResponse[]>> {
    return this.promotionService.findMine(req.user.id);
  }

  @Post('check-promotion')
  @UseGuards(JwtAuthGuard)
  @HttpCode(HttpStatus.OK)
  async checkPromotion(
    @Body() dto: CheckPromotionDto,
    @Req() req: IAuthenticatedRequest,
  ): Promise<ApiResponse<ICheckedPromotionResponse>> {
    return this.promotionService.checkPromotion(dto, req.user.id);
  }

  @Get(':id')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(EUserRole.ADMIN, EUserRole.STAFF)
  @HttpCode(HttpStatus.OK)
  async findOne(
    @Param('id', ParseIntPipe) id: number,
  ): Promise<ApiResponse<Promotion>> {
    return this.promotionService.findOne(id);
  }

  @Put(':id')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(EUserRole.ADMIN)
  @HttpCode(HttpStatus.OK)
  async update(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdatePromotionDto,
  ): Promise<ApiResponse<Promotion>> {
    return this.promotionService.update(id, dto);
  }

  @Delete(':id')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(EUserRole.ADMIN)
  @HttpCode(HttpStatus.OK)
  async remove(
    @Param('id', ParseIntPipe) id: number,
  ): Promise<ApiResponse<null>> {
    return this.promotionService.remove(id);
  }
}
