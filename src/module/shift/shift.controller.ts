import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseIntPipe,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiResponse } from '../../core/dto/ApiResponse.dto';
import { JwtAuthGuard } from '../../core/security/jwt/jwt-auth.guard';
import type { IAuthenticatedRequest } from '../../core/security/jwt/jwt-payload.interface';
import { Roles } from '../../core/security/roles/roles.decorator';
import { RolesGuard } from '../../core/security/roles/roles.guard';
import { EUserRole } from '../users/enums/user.enum';
import {
  CloseShiftDto,
  GetShiftsQueryDto,
  OpenShiftDto,
} from './dto/shift.dto';
import { IShiftSummary, ShiftService } from './shift.service';

@Controller('shifts')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(EUserRole.ADMIN, EUserRole.STAFF)
export class ShiftController {
  constructor(private readonly shiftService: ShiftService) {}

  @Get()
  async getShifts(
    @Req() req: IAuthenticatedRequest,
    @Query() query: GetShiftsQueryDto,
  ): Promise<ApiResponse<IShiftSummary[]>> {
    return this.shiftService.getShifts(req.user, query);
  }

  @Get('current')
  async getCurrentShift(
    @Req() req: IAuthenticatedRequest,
  ): Promise<ApiResponse<IShiftSummary | null>> {
    return this.shiftService.getCurrentShift(req.user.id);
  }

  @Post('open')
  @HttpCode(HttpStatus.CREATED)
  async openShift(
    @Req() req: IAuthenticatedRequest,
    @Body() dto: OpenShiftDto,
  ): Promise<ApiResponse<IShiftSummary>> {
    return this.shiftService.openShift(req.user, dto);
  }

  @Post(':id/close')
  @HttpCode(HttpStatus.OK)
  async closeShift(
    @Req() req: IAuthenticatedRequest,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: CloseShiftDto,
  ): Promise<ApiResponse<IShiftSummary>> {
    return this.shiftService.closeShift(id, req.user, dto);
  }
}
