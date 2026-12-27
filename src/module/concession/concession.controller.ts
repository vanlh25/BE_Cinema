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
} from '@nestjs/common';
import { ApiResponse } from '../../core/dto/ApiResponse.dto';
import { JwtAuthGuard } from '../../core/security/jwt/jwt-auth.guard';
import { Roles } from '../../core/security/roles/roles.decorator';
import { RolesGuard } from '../../core/security/roles/roles.guard';
import { EUserRole } from '../users/enums/user.enum';
import {
  ConcessionService,
  ConcessionView,
  ICinemaStock,
} from './concession.service';
import {
  AdjustStocksDto,
  CreateConcessionProductDto,
  GetConcessionsQueryDto,
  UpdateConcessionProductDto,
} from './dto/concession.dto';

@Controller('concessions')
export class ConcessionController {
  constructor(private readonly concessionService: ConcessionService) {}

  @Post()
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(EUserRole.ADMIN)
  @HttpCode(HttpStatus.CREATED)
  async create(
    @Body() dto: CreateConcessionProductDto,
  ): Promise<ApiResponse<ConcessionView>> {
    return this.concessionService.create(dto);
  }

  @Get()
  @HttpCode(HttpStatus.OK)
  async findAll(
    @Query() query: GetConcessionsQueryDto,
  ): Promise<ApiResponse<ConcessionView[]>> {
    return this.concessionService.findAll(query);
  }

  @Get(':id')
  @HttpCode(HttpStatus.OK)
  async findOne(
    @Param('id', ParseIntPipe) id: number,
  ): Promise<ApiResponse<ConcessionView>> {
    return this.concessionService.findOne(id);
  }

  @Get(':id/stocks')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(EUserRole.ADMIN)
  @HttpCode(HttpStatus.OK)
  async getStocks(
    @Param('id', ParseIntPipe) id: number,
  ): Promise<ApiResponse<ICinemaStock[]>> {
    return this.concessionService.getStocks(id);
  }

  @Post(':id/stocks')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(EUserRole.ADMIN)
  @HttpCode(HttpStatus.OK)
  async adjustStocks(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: AdjustStocksDto,
  ): Promise<ApiResponse<ICinemaStock[]>> {
    return this.concessionService.adjustStocks(id, dto);
  }

  @Put(':id')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(EUserRole.ADMIN)
  @HttpCode(HttpStatus.OK)
  async update(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateConcessionProductDto,
  ): Promise<ApiResponse<ConcessionView>> {
    return this.concessionService.update(id, dto);
  }

  @Delete(':id')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(EUserRole.ADMIN)
  @HttpCode(HttpStatus.OK)
  async remove(
    @Param('id', ParseIntPipe) id: number,
  ): Promise<ApiResponse<null>> {
    return this.concessionService.remove(id);
  }
}
