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
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiResponse } from '../../core/dto/ApiResponse.dto';
import { PaginationQueryDto } from '../../core/dto/pagination-query.dto';
import type { BookingActor } from '../../core/security/guest/booking-actor';
import { CurrentActor } from '../../core/security/guest/booking-actor.decorator';
import { BookingActorGuard } from '../../core/security/guest/booking-actor.guard';
import { JwtAuthGuard } from '../../core/security/jwt/jwt-auth.guard';
import type { IAuthenticatedRequest } from '../../core/security/jwt/jwt-payload.interface';
import { Roles } from '../../core/security/roles/roles.decorator';
import { RolesGuard } from '../../core/security/roles/roles.guard';
import { EUserRole } from '../users/enums/user.enum';
import {
  CheckInOrderDto,
  CheckInTicketDto,
  GetCheckInHistoryQueryDto,
} from './dto/ticket-checkin.dto';
import {
  BulkCreateTicketPriceDto,
  CreateTicketPriceDto,
  UpdateTicketPriceDto,
} from './dto/ticket-price.dto';
import { TicketPrice } from './entities/ticket-price.entity';
import { Ticket } from './entities/ticket.entity';
import {
  ICheckInHistoryResponse,
  ITicketLookupResponse,
  TicketService,
} from './ticket.service';

@Controller('tickets')
export class TicketController {
  constructor(private readonly ticketService: TicketService) {}

  // ─── TICKET PRICE (CHỈ ADMIN CẤU HÌNH) ────────────────────────────────

  @Post('prices')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(EUserRole.ADMIN)
  @HttpCode(HttpStatus.CREATED)
  async createTicketPrice(
    @Body() dto: CreateTicketPriceDto,
  ): Promise<ApiResponse<TicketPrice>> {
    return this.ticketService.createTicketPrice(dto);
  }

  @Post('prices/bulk')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(EUserRole.ADMIN)
  @HttpCode(HttpStatus.CREATED)
  async bulkCreateTicketPrices(
    @Body() dto: BulkCreateTicketPriceDto,
  ): Promise<ApiResponse<TicketPrice[]>> {
    return this.ticketService.bulkCreateTicketPrices(dto);
  }

  @Get('prices')
  @HttpCode(HttpStatus.OK)
  async getTicketPrices(): Promise<ApiResponse<TicketPrice[]>> {
    return this.ticketService.getTicketPrices();
  }

  @Put('prices/:id')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(EUserRole.ADMIN)
  @HttpCode(HttpStatus.OK)
  async updateTicketPrice(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateTicketPriceDto,
  ): Promise<ApiResponse<TicketPrice>> {
    return this.ticketService.updateTicketPrice(id, dto);
  }

  @Delete('prices/:id')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(EUserRole.ADMIN)
  @HttpCode(HttpStatus.OK)
  async deleteTicketPrice(
    @Param('id', ParseIntPipe) id: number,
  ): Promise<ApiResponse<null>> {
    return this.ticketService.deleteTicketPrice(id);
  }

  // ─── CUSTOMER & STAFF TICKET ENDPOINTS (ĐẶT TRƯỚC ROUTE :id) ──────────

  @Get('my-tickets')
  @UseGuards(JwtAuthGuard)
  @HttpCode(HttpStatus.OK)
  async getMyTickets(
    @Req() req: IAuthenticatedRequest,
    @Query() query: PaginationQueryDto,
  ): Promise<ApiResponse<Ticket[]>> {
    return this.ticketService.getMyTickets(req.user.id, query);
  }

  @Get('booking/:bookingId')
  @UseGuards(BookingActorGuard)
  @HttpCode(HttpStatus.OK)
  async getTicketsByBooking(
    @CurrentActor() actor: BookingActor,
    @Param('bookingId', ParseIntPipe) bookingId: number,
  ): Promise<ApiResponse<Ticket[]>> {
    return this.ticketService.getTicketsByBooking(bookingId, actor);
  }

  @Get('lookup/:code')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(EUserRole.ADMIN, EUserRole.STAFF)
  @HttpCode(HttpStatus.OK)
  async lookupByCode(
    @Req() req: IAuthenticatedRequest,
    @Param('code') code: string,
  ): Promise<ApiResponse<ITicketLookupResponse>> {
    return this.ticketService.lookupByCode(code, req.user);
  }

  @Get('checkins')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(EUserRole.ADMIN, EUserRole.STAFF)
  @HttpCode(HttpStatus.OK)
  async getCheckInHistory(
    @Req() req: IAuthenticatedRequest,
    @Query() query: GetCheckInHistoryQueryDto,
  ): Promise<ApiResponse<ICheckInHistoryResponse>> {
    return this.ticketService.getCheckInHistory(query, req.user);
  }

  @Post('orders/:bookingCode/checkin')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(EUserRole.ADMIN, EUserRole.STAFF)
  @HttpCode(HttpStatus.OK)
  async checkInOrder(
    @Req() req: IAuthenticatedRequest,
    @Param('bookingCode') bookingCode: string,
    @Body() dto: CheckInOrderDto,
  ): Promise<ApiResponse<Ticket[]>> {
    return this.ticketService.checkInOrder(bookingCode, req.user.id, dto);
  }

  @Post(':qrCode/checkin')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(EUserRole.ADMIN, EUserRole.STAFF)
  @HttpCode(HttpStatus.OK)
  async checkInByQrCode(
    @Req() req: IAuthenticatedRequest,
    @Param('qrCode') qrCode: string,
    @Body() dto?: CheckInTicketDto,
  ): Promise<ApiResponse<Ticket>> {
    return this.ticketService.checkInByQrCode(qrCode, req.user.id, dto);
  }

  @Get(':id')
  @UseGuards(JwtAuthGuard)
  @HttpCode(HttpStatus.OK)
  async getTicketById(
    @Req() req: IAuthenticatedRequest,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<ApiResponse<Ticket>> {
    return this.ticketService.getTicketById(id, req.user);
  }
}
