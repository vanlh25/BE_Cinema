import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseIntPipe,
  Post,
  Put,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { limitByClient } from '../../core/security/throttler/client-limit';
import type { Response } from 'express';
import { ApiResponse } from '../../core/dto/ApiResponse.dto';
import { PaginationQueryDto } from '../../core/dto/pagination-query.dto';
import {
  isGuest,
  readGuestSessionId,
  toSeatOwner,
} from '../../core/security/guest/booking-actor';
import type {
  BookingActor,
  IBookingActorRequest,
} from '../../core/security/guest/booking-actor';
import { CurrentActor } from '../../core/security/guest/booking-actor.decorator';
import { BookingActorGuard } from '../../core/security/guest/booking-actor.guard';
import { JwtAuthGuard } from '../../core/security/jwt/jwt-auth.guard';
import type { IAuthenticatedRequest } from '../../core/security/jwt/jwt-payload.interface';
import { Roles } from '../../core/security/roles/roles.decorator';
import { RolesGuard } from '../../core/security/roles/roles.guard';
import { EUserRole } from '../users/enums/user.enum';
import {
  BookingService,
  IActiveSeatHoldResponse,
  IBookingQuote,
  IHoldSeatsResponse,
  IShowtimeSeatsResponse,
  IUpdateConcessionsResponse,
} from './booking.service';
import {
  ClaimGuestHoldDto,
  CreateBookingDto,
  GetBookingsQueryDto,
  HoldSeatsDto,
  ReleaseSeatsDto,
} from './dto/booking.dto';
import {
  ConcessionHandoverService,
  IHandoverResult,
} from './concession-handover.service';
import { UpdateBookingConcessionsDto } from './dto/update-concessions.dto';
import { Booking } from './entities/booking.entity';
import { GuestSessionService } from './guest-session.service';

@Controller('bookings')
export class BookingController {
  constructor(
    private readonly bookingService: BookingService,
    private readonly guestSessionService: GuestSessionService,
    private readonly handoverService: ConcessionHandoverService,
  ) {}

  @Get()
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(EUserRole.ADMIN, EUserRole.STAFF)
  @HttpCode(HttpStatus.OK)
  async getAllBookings(
    @Req() req: IAuthenticatedRequest,
    @Query() query: GetBookingsQueryDto,
  ): Promise<ApiResponse<Booking[]>> {
    return this.bookingService.getAllBookings(query, req.user);
  }

  @Post('hold-seats')
  @UseGuards(BookingActorGuard)
  @Throttle({ default: { limit: limitByClient(15, 60), ttl: 60000 } })
  @HttpCode(HttpStatus.OK)
  async holdSeats(
    @Req() req: IBookingActorRequest,
    @Res({ passthrough: true }) res: Response,
    @Body() dto: HoldSeatsDto,
  ): Promise<ApiResponse<IHoldSeatsResponse>> {
    // Khách giữ ghế lần đầu thì được cấp phiên riêng
    const actor =
      req.user ??
      req.guest ??
      (await this.guestSessionService.start(req.ip ?? 'unknown', res));
    return this.bookingService.holdSeats(toSeatOwner(actor), dto);
  }

  @Post('release-seats')
  @UseGuards(BookingActorGuard)
  @HttpCode(HttpStatus.OK)
  async releaseSeats(
    @CurrentActor() actor: BookingActor,
    @Body() dto: ReleaseSeatsDto,
  ): Promise<ApiResponse<null>> {
    return this.bookingService.releaseSeats(toSeatOwner(actor), dto);
  }

  @Post()
  @UseGuards(BookingActorGuard)
  @Throttle({ default: { limit: limitByClient(15, 60), ttl: 60000 } })
  @HttpCode(HttpStatus.CREATED)
  async createBooking(
    @CurrentActor() actor: BookingActor,
    @Body() dto: CreateBookingDto,
  ): Promise<ApiResponse<Booking>> {
    return isGuest(actor)
      ? this.bookingService.createBooking(null, dto, undefined, actor)
      : this.bookingService.createBooking(actor.id, dto);
  }

  @Post('claim-guest-hold')
  @UseGuards(JwtAuthGuard)
  @HttpCode(HttpStatus.OK)
  async claimGuestHold(
    @Req() req: IAuthenticatedRequest,
    @Body() dto: ClaimGuestHoldDto,
  ): Promise<ApiResponse<IActiveSeatHoldResponse>> {
    return this.bookingService.claimGuestHold(
      { ...req.user, guestSessionId: readGuestSessionId(req) ?? undefined },
      dto.showtimeId,
    );
  }

  @Post('quote')
  @UseGuards(BookingActorGuard)
  @Throttle({ default: { limit: limitByClient(60, 120), ttl: 60000 } })
  @HttpCode(HttpStatus.OK)
  async quoteBooking(
    @CurrentActor() actor: BookingActor,
    @Body() dto: CreateBookingDto,
  ): Promise<ApiResponse<IBookingQuote>> {
    return this.bookingService.quoteBooking(actor, dto);
  }

  @Post('staff/hold-seats')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(EUserRole.ADMIN, EUserRole.STAFF)
  @HttpCode(HttpStatus.OK)
  async staffHoldSeats(
    @Req() req: IAuthenticatedRequest,
    @Body() dto: HoldSeatsDto,
  ): Promise<ApiResponse<IHoldSeatsResponse>> {
    return this.bookingService.staffHoldSeats(req.user, dto);
  }

  @Post('staff/quote')
  // Quầy tính lại tiền sau mỗi lần chọn món
  @Throttle({ default: { limit: 240, ttl: 60000 } })
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(EUserRole.ADMIN, EUserRole.STAFF)
  @HttpCode(HttpStatus.OK)
  async staffQuoteBooking(
    @Req() req: IAuthenticatedRequest,
    @Body() dto: CreateBookingDto,
  ): Promise<ApiResponse<IBookingQuote>> {
    return this.bookingService.staffQuoteBooking(req.user, dto);
  }

  @Post('staff')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(EUserRole.ADMIN, EUserRole.STAFF)
  @HttpCode(HttpStatus.CREATED)
  async staffCreateBooking(
    @Req() req: IAuthenticatedRequest,
    @Body() dto: CreateBookingDto,
  ): Promise<ApiResponse<Booking>> {
    return this.bookingService.staffCreateBooking(req.user, dto);
  }

  @Get('showtime/:showtimeId/seats')
  @HttpCode(HttpStatus.OK)
  async getBookedSeatsForShowtime(
    @Param('showtimeId', ParseIntPipe) showtimeId: number,
  ): Promise<ApiResponse<IShowtimeSeatsResponse>> {
    return this.bookingService.getBookedSeatsForShowtime(showtimeId);
  }

  @Get('showtime/:showtimeId/my-hold')
  @UseGuards(BookingActorGuard)
  @HttpCode(HttpStatus.OK)
  async getMyActiveHold(
    @Req() req: IBookingActorRequest,
    @Param('showtimeId', ParseIntPipe) showtimeId: number,
  ): Promise<ApiResponse<IActiveSeatHoldResponse>> {
    const actor = req.user ?? req.guest;
    return this.bookingService.getMyActiveHold(
      actor ? toSeatOwner(actor) : null,
      showtimeId,
    );
  }

  // Khách mất kết nối hoặc tải lại trang tìm được đơn vừa tạo
  @Get('guest-pending')
  @UseGuards(BookingActorGuard)
  @HttpCode(HttpStatus.OK)
  async getGuestPendingOrder(
    @Req() req: IBookingActorRequest,
  ): Promise<ApiResponse<Booking | null>> {
    return this.bookingService.getGuestPendingOrder(readGuestSessionId(req));
  }

  @Get('my-bookings')
  @UseGuards(JwtAuthGuard)
  @HttpCode(HttpStatus.OK)
  async getUserBookingHistory(
    @Req() req: IAuthenticatedRequest,
    @Query() query: PaginationQueryDto,
  ): Promise<ApiResponse<Booking[]>> {
    return this.bookingService.getUserBookingHistory(req.user.id, query);
  }

  @Get(':id')
  @UseGuards(BookingActorGuard)
  @HttpCode(HttpStatus.OK)
  async getBookingDetail(
    @CurrentActor() actor: BookingActor,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<ApiResponse<Booking>> {
    return this.bookingService.getBookingDetail(id, actor);
  }

  @Put(':id/concessions')
  @UseGuards(JwtAuthGuard)
  @HttpCode(HttpStatus.OK)
  async updateBookingConcessions(
    @Req() req: IAuthenticatedRequest,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateBookingConcessionsDto,
  ): Promise<ApiResponse<IUpdateConcessionsResponse>> {
    return this.bookingService.updateBookingConcessions(id, req.user, dto);
  }

  @Post(':id/deliver-concessions')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(EUserRole.ADMIN, EUserRole.STAFF)
  @HttpCode(HttpStatus.OK)
  async deliverConcessions(
    @Req() req: IAuthenticatedRequest,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<ApiResponse<IHandoverResult>> {
    return this.handoverService.deliver(id, req.user);
  }

  @Post(':id/cancel')
  @UseGuards(BookingActorGuard)
  @HttpCode(HttpStatus.OK)
  async cancelBooking(
    @CurrentActor() actor: BookingActor,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<ApiResponse<null>> {
    return this.bookingService.cancelBooking(id, actor);
  }
}
