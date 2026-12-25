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
  Res,
  UseGuards,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SkipThrottle, Throttle } from '@nestjs/throttler';
import { limitByClient } from '../../core/security/throttler/client-limit';
import type { Request, Response } from 'express';
import { ENV_VARS } from '../../constants/env.constants';
import { ApiResponse } from '../../core/dto/ApiResponse.dto';
import type { BookingActor } from '../../core/security/guest/booking-actor';
import { CurrentActor } from '../../core/security/guest/booking-actor.decorator';
import { BookingActorGuard } from '../../core/security/guest/booking-actor.guard';
import { CreatePaymentUrlDto } from './dto/create-payment-url.dto';
import {
  ICreatePaymentUrlResponse,
  IPaymentStatusResponse,
  IPrepareCheckoutResponse,
  IVnpayIpnResponse,
  PaymentService,
} from './payment.service';
import type { IMoMoIpnPayload } from './services/momo.service';
import {
  IResendResult,
  TicketEmailService,
} from './services/ticket-email.service';
import type { VnpayQueryParams } from './services/vnpay.service';

@Controller('payments')
export class PaymentController {
  constructor(
    private readonly paymentService: PaymentService,
    private readonly configService: ConfigService,
    private readonly ticketEmailService: TicketEmailService,
  ) {}

  @Get('prepare/:bookingId')
  @UseGuards(BookingActorGuard)
  @HttpCode(HttpStatus.OK)
  async prepareCheckout(
    @CurrentActor() actor: BookingActor,
    @Param('bookingId', ParseIntPipe) bookingId: number,
  ): Promise<ApiResponse<IPrepareCheckoutResponse>> {
    return this.paymentService.prepareCheckout(actor, bookingId);
  }

  @Post('checkout')
  @UseGuards(BookingActorGuard)
  @Throttle({ default: { limit: limitByClient(15, 60), ttl: 60000 } })
  @HttpCode(HttpStatus.OK)
  async createPaymentUrl(
    @CurrentActor() actor: BookingActor,
    @Req() req: Request,
    @Body() dto: CreatePaymentUrlDto,
  ): Promise<ApiResponse<ICreatePaymentUrlResponse>> {
    const clientIp = this.extractClientIpv4(req);
    return this.paymentService.createPaymentUrl(actor, dto, clientIp);
  }

  @Post('bookings/:bookingId/resend-tickets')
  @UseGuards(BookingActorGuard)
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @HttpCode(HttpStatus.OK)
  async resendTickets(
    @CurrentActor() actor: BookingActor,
    @Param('bookingId', ParseIntPipe) bookingId: number,
  ): Promise<ApiResponse<IResendResult>> {
    return this.ticketEmailService.resendForActor(bookingId, actor);
  }

  @Get('status/:bookingId')
  @UseGuards(BookingActorGuard)
  @HttpCode(HttpStatus.OK)
  async getPaymentStatus(
    @CurrentActor() actor: BookingActor,
    @Param('bookingId', ParseIntPipe) bookingId: number,
  ): Promise<ApiResponse<IPaymentStatusResponse>> {
    return this.paymentService.getPaymentStatus(actor, bookingId);
  }

  @Get('status-by-code/:bookingCode')
  @UseGuards(BookingActorGuard)
  @HttpCode(HttpStatus.OK)
  async getPaymentStatusByCode(
    @CurrentActor() actor: BookingActor,
    @Param('bookingCode') bookingCode: string,
  ): Promise<ApiResponse<IPaymentStatusResponse>> {
    return this.paymentService.getPaymentStatusByBookingCode(
      actor,
      bookingCode,
    );
  }

  // ─── IPN / WEBHOOK ENDPOINTS (BỎ RATE LIMIT, BẮT BUỘC VERIFY CHỮ KÝ) ──

  @Post('momo/ipn')
  @SkipThrottle()
  @HttpCode(HttpStatus.NO_CONTENT)
  async handleMoMoIPN(@Body() ipnData: IMoMoIpnPayload): Promise<void> {
    await this.paymentService.processMoMoIPN(ipnData);
  }

  @Get('vnpay/ipn')
  @SkipThrottle()
  async handleVnpayIPN(
    @Query() query: VnpayQueryParams,
  ): Promise<IVnpayIpnResponse> {
    return this.paymentService.processVnpayIPN(query);
  }

  // ─── RETURN URL REDIRECTS ─────────────────────────────────────────────

  @Get('vnpay/return')
  async handleVnpayReturn(
    @Query() query: VnpayQueryParams,
    @Res() res: Response,
  ): Promise<void> {
    this.redirectToResult(
      res,
      await this.paymentService.handleVnpayReturn(query),
    );
  }

  @Get('momo/return')
  async handleMoMoReturn(
    @Query('orderId') orderCode: string,
    @Res() res: Response,
  ): Promise<void> {
    this.redirectToResult(
      res,
      await this.paymentService.handleMomoReturn(orderCode ?? ''),
    );
  }

  @Get('paypal/capture')
  async handlePayPalCapture(
    @Query('orderCode') orderCode: string,
    @Query('token') paypalToken: string,
    @Res() res: Response,
  ): Promise<void> {
    this.redirectToResult(
      res,
      await this.paymentService.handlePaypalReturn(
        orderCode ?? '',
        paypalToken,
      ),
    );
  }

  @Get('paypal/cancel')
  async handlePayPalCancel(
    @Query('orderCode') orderCode: string,
    @Query('token') paypalToken: string,
    @Res() res: Response,
  ): Promise<void> {
    this.redirectToResult(
      res,
      await this.paymentService.handlePaypalCancel(
        orderCode ?? '',
        paypalToken,
      ),
    );
  }

  @Get('stripe/return')
  async handleStripeReturn(
    @Query('orderCode') orderCode: string,
    @Res() res: Response,
  ): Promise<void> {
    this.redirectToResult(
      res,
      await this.paymentService.handleStripeReturn(orderCode ?? ''),
    );
  }

  @Get('stripe/cancel')
  async handleStripeCancel(
    @Query('orderCode') orderCode: string,
    @Query('token') token: string,
    @Res() res: Response,
  ): Promise<void> {
    this.redirectToResult(
      res,
      await this.paymentService.handleStripeCancel(
        orderCode ?? '',
        String(token ?? ''),
      ),
    );
  }

  /** Trang kết quả tự đọc trạng thái thật nên URL chỉ mang mã đơn. */
  private redirectToResult(res: Response, bookingCode: string): void {
    res.redirect(
      `${this.getPrimaryFrontendUrl()}/booking/payment-result?bookingCode=${encodeURIComponent(bookingCode)}`,
    );
  }

  private getPrimaryFrontendUrl(): string {
    const raw =
      this.configService.get<string>(ENV_VARS.FRONTEND_URL) ||
      'http://localhost:5173';
    return raw.split(',')[0].trim();
  }

  private extractClientIpv4(req: Request): string {
    const forwarded = req.headers['x-forwarded-for'];
    const rawIp =
      (Array.isArray(forwarded) ? forwarded[0] : forwarded?.split(',')[0]) ||
      req.socket?.remoteAddress ||
      req.ip ||
      '127.0.0.1';
    const cleaned = rawIp.trim().replace(/^::ffff:/, '');
    return cleaned === '::1' ? '127.0.0.1' : cleaned;
  }
}
