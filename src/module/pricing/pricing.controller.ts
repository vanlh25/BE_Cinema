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
  UseGuards,
} from '@nestjs/common';
import { ApiResponse } from '../../core/dto/ApiResponse.dto';
import { JwtAuthGuard } from '../../core/security/jwt/jwt-auth.guard';
import { Roles } from '../../core/security/roles/roles.decorator';
import { RolesGuard } from '../../core/security/roles/roles.guard';
import { EUserRole } from '../users/enums/user.enum';
import { CreateHolidayDto, UpdatePriceRulesDto } from './dto/pricing.dto';
import { Holiday } from './entities/holiday.entity';
import { IPriceRulesResponse, PricingService } from './pricing.service';

@Controller('pricing')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(EUserRole.ADMIN)
export class PricingController {
  constructor(private readonly pricingService: PricingService) {}

  @Get('rules')
  @HttpCode(HttpStatus.OK)
  async getRules(): Promise<ApiResponse<IPriceRulesResponse>> {
    return this.pricingService.getRules();
  }

  @Put('rules')
  @HttpCode(HttpStatus.OK)
  async updateRules(
    @Body() dto: UpdatePriceRulesDto,
  ): Promise<ApiResponse<IPriceRulesResponse>> {
    return this.pricingService.updateRules(dto);
  }

  @Post('holidays')
  @HttpCode(HttpStatus.CREATED)
  async addHoliday(
    @Body() dto: CreateHolidayDto,
  ): Promise<ApiResponse<Holiday>> {
    return this.pricingService.addHoliday(dto);
  }

  @Delete('holidays/:id')
  @HttpCode(HttpStatus.OK)
  async removeHoliday(
    @Param('id', ParseIntPipe) id: number,
  ): Promise<ApiResponse<null>> {
    return this.pricingService.removeHoliday(id);
  }
}
