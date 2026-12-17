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
import type { Response } from 'express';
import { ENV_VARS } from '../../constants/env.constants';
import { ApiResponse } from '../../core/dto/ApiResponse.dto';
import { JwtAuthGuard } from '../../core/security/jwt/jwt-auth.guard';
import type { IAuthenticatedRequest } from '../../core/security/jwt/jwt-payload.interface';
import { CreatePaymentUrlDto } from './dto/create-payment-url.dto';
import {
  ICreatePaymentUrlResponse,
  IPaymentStatusResponse,
  IPrepareCheckoutResponse,
  IVnpayIpnResponse,
  PaymentService,
} from './payment.service';
import type { IMoMoIpnPayload } from './services/momo.service';
import type { VnpayQueryParams } from './services/vnpay.service';

@Controller('payments')
export class PaymentController {
  constructor(
    private readonly paymentService: PaymentService,
    private readonly configService: ConfigService,
  ) {}

  @Get('prepare/:bookingId')
  @UseGuards(JwtAuthGuard)
  @HttpCode(HttpStatus.OK)
  async prepareCheckout(
    @Req() req: IAuthenticatedRequest,
    @Param('bookingId', ParseIntPipe) bookingId: number,
  ): Promise<ApiResponse<IPrepareCheckoutResponse>> {
    return this.paymentService.prepareCheckout(req.user, bookingId);
  }

  @Post('checkout')
  @UseGuards(JwtAuthGuard)
  @Throttle({ default: { limit: 15, ttl: 60000 } })
  @HttpCode(HttpStatus.OK)
  async createPaymentUrl(
    @Req() req: IAuthenticatedRequest,
    @Body() dto: CreatePaymentUrlDto,
  ): Promise<ApiResponse<ICreatePaymentUrlResponse>> {
    const clientIp = this.extractClientIpv4(req);
    return this.paymentService.createPaymentUrl(req.user, dto, clientIp);
  }

  @Get('status/:bookingId')
  @UseGuards(JwtAuthGuard)
  @HttpCode(HttpStatus.OK)
  async getPaymentStatus(
    @Req() req: IAuthenticatedRequest,
    @Param('bookingId', ParseIntPipe) bookingId: number,
  ): Promise<ApiResponse<IPaymentStatusResponse>> {
    return this.paymentService.getPaymentStatus(req.user, bookingId);
  }

  @Get('status-by-code/:bookingCode')
  @UseGuards(JwtAuthGuard)
  @HttpCode(HttpStatus.OK)
  async getPaymentStatusByCode(
    @Req() req: IAuthenticatedRequest,
    @Param('bookingCode') bookingCode: string,
  ): Promise<ApiResponse<IPaymentStatusResponse>> {
    return this.paymentService.getPaymentStatusByBookingCode(
      req.user,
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
  handleVnpayReturn(
    @Query('vnp_TxnRef') bookingCode: string,
    @Res() res: Response,
  ): void {
    const encoded = encodeURIComponent(bookingCode ?? '');
    res.redirect(
      `${this.getPrimaryFrontendUrl()}/booking/payment-result?bookingCode=${encoded}`,
    );
  }

  @Get('momo/return')
  handleMoMoReturn(
    @Query('orderId') bookingCode: string,
    @Res() res: Response,
  ): void {
    const encoded = encodeURIComponent(bookingCode ?? '');
    res.redirect(
      `${this.getPrimaryFrontendUrl()}/booking/payment-result?bookingCode=${encoded}`,
    );
  }

  @Get('paypal/capture')
  async handlePayPalCapture(
    @Query('bookingCode') bookingCode: string,
    @Query('token') paypalToken: string,
    @Res() res: Response,
  ): Promise<void> {
    await this.paymentService.capturePayPalOrder(
      bookingCode ?? '',
      paypalToken,
    );
    const encoded = encodeURIComponent(bookingCode ?? '');
    res.redirect(
      `${this.getPrimaryFrontendUrl()}/booking/payment-result?bookingCode=${encoded}`,
    );
  }

  @Get('paypal/cancel')
  async handlePayPalCancel(
    @Query('bookingCode') bookingCode: string,
    @Query('token') paypalToken: string,
    @Res() res: Response,
  ): Promise<void> {
    await this.paymentService.cancelPayPalOrder(
      bookingCode ?? '',
      paypalToken,
    );
    const encoded = encodeURIComponent(bookingCode ?? '');
    res.redirect(
      `${this.getPrimaryFrontendUrl()}/booking/payment-result?bookingCode=${encoded}`,
    );
  }

  private getPrimaryFrontendUrl(): string {
    const raw =
      this.configService.get<string>(ENV_VARS.FRONTEND_URL) ||
      'http://localhost:5173';
    return raw.split(',')[0].trim();
  }

  private extractClientIpv4(req: IAuthenticatedRequest): string {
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
