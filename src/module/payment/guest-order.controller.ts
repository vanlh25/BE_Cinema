import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Ip,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { ApiResponse } from '../../core/dto/ApiResponse.dto';
import type { BookingActor } from '../../core/security/guest/booking-actor';
import { CurrentActor } from '../../core/security/guest/booking-actor.decorator';
import { BookingActorGuard } from '../../core/security/guest/booking-actor.guard';
import {
  GuestScheduleChoiceDto,
  LookupGuestOrderDto,
} from './dto/guest-order.dto';
import { GuestOrderService, IGuestOrder } from './services/guest-order.service';
import { IResendResult } from './services/ticket-email.service';

@Controller('guest-orders')
export class GuestOrderController {
  constructor(private readonly guestOrderService: GuestOrderService) {}

  @Post('lookup')
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @HttpCode(HttpStatus.OK)
  async lookup(
    @Body() dto: LookupGuestOrderDto,
    @Ip() ip: string,
  ): Promise<ApiResponse<IGuestOrder>> {
    return this.guestOrderService.lookup(dto, ip);
  }

  @Post('schedule-choice')
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @HttpCode(HttpStatus.OK)
  async chooseSchedule(
    @Body() dto: GuestScheduleChoiceDto,
    @Ip() ip: string,
  ): Promise<ApiResponse<null>> {
    return this.guestOrderService.chooseSchedule(dto, ip);
  }

  @Post('resend-tickets')
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @HttpCode(HttpStatus.OK)
  async resendTickets(
    @Body() dto: LookupGuestOrderDto,
    @Ip() ip: string,
  ): Promise<ApiResponse<IResendResult>> {
    return this.guestOrderService.resendTickets(dto, ip);
  }

  @Get(':bookingCode')
  @UseGuards(BookingActorGuard)
  @HttpCode(HttpStatus.OK)
  async getOwnOrder(
    @CurrentActor() actor: BookingActor,
    @Param('bookingCode') bookingCode: string,
  ): Promise<ApiResponse<IGuestOrder>> {
    return this.guestOrderService.getOwnOrder(bookingCode, actor);
  }
}
