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
  CompleteRefundDto,
  GetRefundsQueryDto,
  ScheduleChoiceDto,
} from './dto/refund.dto';
import { Refund } from './entities/refund.entity';
import { RefundDeskService } from './services/refund-desk.service';
import { ScheduleChangeService } from './services/schedule-change.service';

@Controller()
@UseGuards(JwtAuthGuard, RolesGuard)
export class RefundController {
  constructor(
    private readonly refundDeskService: RefundDeskService,
    private readonly scheduleChangeService: ScheduleChangeService,
  ) {}

  @Get('refunds')
  @Roles(EUserRole.ADMIN)
  async getRefunds(
    @Query() query: GetRefundsQueryDto,
  ): Promise<ApiResponse<Refund[]>> {
    return this.refundDeskService.getRefunds(query);
  }

  @Post('refunds/:id/complete')
  @Roles(EUserRole.ADMIN)
  @HttpCode(HttpStatus.OK)
  async completeRefund(
    @Req() req: IAuthenticatedRequest,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: CompleteRefundDto,
  ): Promise<ApiResponse<null>> {
    return this.refundDeskService.completeRefund(id, req.user.id, dto);
  }

  @Post('bookings/:id/schedule-choice')
  @HttpCode(HttpStatus.OK)
  async chooseSchedule(
    @Req() req: IAuthenticatedRequest,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: ScheduleChoiceDto,
  ): Promise<ApiResponse<null>> {
    return this.scheduleChangeService.choose(id, req.user, dto.action);
  }
}
