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
  BookingService,
  IActiveSeatHoldResponse,
  IBookingQuote,
  IHoldSeatsResponse,
  IShowtimeSeatsResponse,
  IUpdateConcessionsResponse,
} from './booking.service';
import {
  CreateBookingDto,
  GetBookingsQueryDto,
  HoldSeatsDto,
  ReleaseSeatsDto,
} from './dto/booking.dto';
import { UpdateBookingConcessionsDto } from './dto/update-concessions.dto';
import { Booking } from './entities/booking.entity';

@Controller('bookings')
export class BookingController {
  constructor(private readonly bookingService: BookingService) {}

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
  @UseGuards(JwtAuthGuard)
  @Throttle({ default: { limit: 15, ttl: 60000 } })
  @HttpCode(HttpStatus.OK)
  async holdSeats(
    @Req() req: IAuthenticatedRequest,
    @Body() dto: HoldSeatsDto,
  ): Promise<ApiResponse<IHoldSeatsResponse>> {
    return this.bookingService.holdSeats(req.user.id, dto);
  }

  @Post('release-seats')
  @UseGuards(JwtAuthGuard)
  @HttpCode(HttpStatus.OK)
  async releaseSeats(
    @Req() req: IAuthenticatedRequest,
    @Body() dto: ReleaseSeatsDto,
  ): Promise<ApiResponse<null>> {
    return this.bookingService.releaseSeats(req.user.id, dto);
  }

  @Post()
  @UseGuards(JwtAuthGuard)
  @Throttle({ default: { limit: 15, ttl: 60000 } })
  @HttpCode(HttpStatus.CREATED)
  async createBooking(
    @Req() req: IAuthenticatedRequest,
    @Body() dto: CreateBookingDto,
  ): Promise<ApiResponse<Booking>> {
    return this.bookingService.createBooking(req.user.id, dto);
  }

  @Post('quote')
  @UseGuards(JwtAuthGuard)
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  @HttpCode(HttpStatus.OK)
  async quoteBooking(
    @Req() req: IAuthenticatedRequest,
    @Body() dto: CreateBookingDto,
  ): Promise<ApiResponse<IBookingQuote>> {
    return this.bookingService.quoteBooking(req.user.id, dto);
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
  @UseGuards(JwtAuthGuard)
  @HttpCode(HttpStatus.OK)
  async getMyActiveHold(
    @Req() req: IAuthenticatedRequest,
    @Param('showtimeId', ParseIntPipe) showtimeId: number,
  ): Promise<ApiResponse<IActiveSeatHoldResponse>> {
    return this.bookingService.getMyActiveHold(req.user.id, showtimeId);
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
  @UseGuards(JwtAuthGuard)
  @HttpCode(HttpStatus.OK)
  async getBookingDetail(
    @Req() req: IAuthenticatedRequest,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<ApiResponse<Booking>> {
    return this.bookingService.getBookingDetail(id, req.user);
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

  @Post(':id/cancel')
  @UseGuards(JwtAuthGuard)
  @HttpCode(HttpStatus.OK)
  async cancelBooking(
    @Req() req: IAuthenticatedRequest,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<ApiResponse<null>> {
    return this.bookingService.cancelBooking(id, req.user);
  }
}
