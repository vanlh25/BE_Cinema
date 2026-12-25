import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Ip,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { CustomException } from '../../core/exceptions/custom.exception';
import { ApiResponse } from '../../core/dto/ApiResponse.dto';
import { JwtAuthGuard } from '../../core/security/jwt/jwt-auth.guard';
import type { IAuthenticatedRequest } from '../../core/security/jwt/jwt-payload.interface';
import { limitByClient } from '../../core/security/throttler/client-limit';
import { AuthService, IAuthResponse } from './auth.service';
import { GoogleIdentityService } from './google-identity.service';
import { GoogleLoginDto, LoginDto } from './dto/login.dto';
import { SendOtpDto } from './dto/otp.dto';
import { ChangePasswordDto, ResetPasswordDto } from './dto/password.dto';
import { RegisterDto } from './dto/register.dto';

const REFRESH_TOKEN_COOKIE_NAME = 'refreshToken';
const LEGACY_ACCESS_COOKIE_NAME = 'accessToken';
const REFRESH_COOKIE_PATH = '/auth';

// Các API này gọi khi chưa đăng nhập nên đếm theo IP, đủ rộng cho cả rạp chung một mạng.
// Dò mật khẩu và dò OTP bị chặn riêng theo từng email trong AuthService.
const SIGN_IN_LIMIT = { default: { limit: 60, ttl: 60000 } };
const OTP_LIMIT = { default: { limit: 20, ttl: 60000 } };
// Mỗi lần mở trang web là một lần làm mới phiên
const REFRESH_LIMIT = {
  default: { limit: limitByClient(60, 200), ttl: 60000 },
};
const CHANGE_PASSWORD_LIMIT = { default: { limit: 10, ttl: 60000 } };

@Controller('auth')
export class AuthController {
  constructor(
    private readonly authService: AuthService,
    private readonly configService: ConfigService,
    private readonly googleIdentity: GoogleIdentityService,
  ) {}

  @Post('login')
  @Throttle(SIGN_IN_LIMIT)
  @HttpCode(HttpStatus.OK)
  async login(
    @Body() loginDto: LoginDto,
    @Ip() ip: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<ApiResponse<IAuthResponse>> {
    const session = await this.authService.login(loginDto, ip);
    this.setRefreshTokenCookie(
      res,
      session.refreshToken,
      session.refreshTtlSeconds,
    );
    return session.response;
  }

  @Post('google')
  @Throttle(SIGN_IN_LIMIT)
  @HttpCode(HttpStatus.OK)
  async loginWithGoogle(
    @Body() dto: GoogleLoginDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<ApiResponse<IAuthResponse>> {
    const profile = await this.googleIdentity.verify(dto.credential);
    const session = await this.authService.loginWithGoogle(profile);
    this.setRefreshTokenCookie(
      res,
      session.refreshToken,
      session.refreshTtlSeconds,
    );
    return session.response;
  }

  @Post('send-otp')
  @Throttle(OTP_LIMIT)
  @HttpCode(HttpStatus.OK)
  async sendOtp(@Body() dto: SendOtpDto): Promise<ApiResponse<null>> {
    return this.authService.sendOtp(dto);
  }

  @Post('register')
  @Throttle(OTP_LIMIT)
  async register(
    @Body() registerDto: RegisterDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<ApiResponse<IAuthResponse>> {
    const session = await this.authService.register(registerDto);
    this.setRefreshTokenCookie(
      res,
      session.refreshToken,
      session.refreshTtlSeconds,
    );
    return session.response;
  }

  @Post('refresh')
  @Throttle(REFRESH_LIMIT)
  @HttpCode(HttpStatus.OK)
  async refresh(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<ApiResponse<IAuthResponse>> {
    const cookies = req.cookies as Record<string, string> | undefined;
    try {
      const session = await this.authService.refreshTokens(
        cookies?.[REFRESH_TOKEN_COOKIE_NAME],
      );
      this.setRefreshTokenCookie(
        res,
        session.refreshToken,
        session.refreshTtlSeconds,
      );
      return session.response;
    } catch (error) {
      // Chỉ xóa cookie khi phiên thật sự không còn hợp lệ; Redis hay database tạm lỗi thì giữ để thử lại
      if (error instanceof CustomException && error.getStatus() < 500) {
        this.clearAuthCookies(res);
      }
      throw error;
    }
  }

  @Post('forgot-password')
  @Throttle(OTP_LIMIT)
  @HttpCode(HttpStatus.OK)
  async forgotPassword(
    @Body() dto: ResetPasswordDto,
  ): Promise<ApiResponse<null>> {
    return this.authService.forgotPassword(dto);
  }

  @UseGuards(JwtAuthGuard)
  @Post('change-password')
  @Throttle(CHANGE_PASSWORD_LIMIT)
  @HttpCode(HttpStatus.OK)
  async changePassword(
    @Req() req: IAuthenticatedRequest,
    @Body() dto: ChangePasswordDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<ApiResponse<null>> {
    const result = await this.authService.changePassword(req.user, dto);
    this.clearAuthCookies(res);
    return result;
  }

  @UseGuards(JwtAuthGuard)
  @Post('logout')
  @HttpCode(HttpStatus.OK)
  async logout(
    @Req() req: IAuthenticatedRequest,
    @Res({ passthrough: true }) res: Response,
  ): Promise<ApiResponse<null>> {
    const cookies = req.cookies as Record<string, string> | undefined;
    const result = await this.authService.logout(
      req.user,
      cookies?.[REFRESH_TOKEN_COOKIE_NAME],
    );
    this.clearAuthCookies(res);
    return result;
  }

  private isProduction(): boolean {
    return this.configService.get<string>('NODE_ENV') === 'production';
  }

  private setRefreshTokenCookie(
    res: Response,
    refreshToken: string,
    ttlSeconds: number,
  ): void {
    // Lưu Refresh Token trong HttpOnly Cookie để chống XSS và giới hạn đường dẫn chỉ gửi tới /auth
    res.cookie(REFRESH_TOKEN_COOKIE_NAME, refreshToken, {
      httpOnly: true,
      secure: this.isProduction(),
      sameSite: 'lax',
      path: REFRESH_COOKIE_PATH,
      maxAge: ttlSeconds * 1000,
    });
  }

  private clearAuthCookies(res: Response): void {
    const isProd = this.isProduction();
    res.clearCookie(REFRESH_TOKEN_COOKIE_NAME, {
      httpOnly: true,
      secure: isProd,
      sameSite: 'lax',
      path: REFRESH_COOKIE_PATH,
    });
    res.clearCookie(LEGACY_ACCESS_COOKIE_NAME, {
      httpOnly: true,
      secure: isProd,
      sameSite: 'strict',
    });
  }
}
