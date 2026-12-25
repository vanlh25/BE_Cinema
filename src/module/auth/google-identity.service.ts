import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { OAuth2Client, TokenPayload } from 'google-auth-library';
import { ENV_VARS } from '../../constants/env.constants';
import { CustomException } from '../../core/exceptions/custom.exception';

export interface IGoogleProfile {
  googleId: string;
  email: string;
  fullName: string;
}

const MAX_NAME_LENGTH = 120;

/** Kiểm tra mã đăng nhập do Google cấp. */
@Injectable()
export class GoogleIdentityService {
  private readonly logger = new Logger(GoogleIdentityService.name);
  private readonly client = new OAuth2Client();

  constructor(private readonly configService: ConfigService) {}

  /**
   * Xác minh chữ ký, hạn dùng và ứng dụng nhận của mã Google.
   *
   * @param credential ID token từ nút Đăng nhập Google
   * @throws CustomException (503) Khi chưa cấu hình GOOGLE_CLIENT_ID
   * @throws CustomException (401) Khi mã sai, hết hạn hoặc cấp cho ứng dụng khác
   * @throws CustomException (400) Khi Google không bảo đảm người này đang sở hữu email
   */
  async verify(credential: string): Promise<IGoogleProfile> {
    const clientId = this.configService
      .get<string>(ENV_VARS.GOOGLE_CLIENT_ID)
      ?.trim();
    if (!clientId) {
      throw new CustomException(
        HttpStatus.SERVICE_UNAVAILABLE,
        'GOOGLE_LOGIN_DISABLED',
        'Đăng nhập Google chưa sẵn sàng, vui lòng dùng email và mật khẩu',
      );
    }

    const payload = await this.readPayload(credential, clientId);
    // SECURITY: chỉ Gmail và email do tổ chức quản lý (hd) là chắc chắn thuộc người đăng nhập.
    // Email khác có thể đã đổi chủ sau khi tạo tài khoản Google, liên kết theo email sẽ mất tài khoản
    const email = payload?.email?.toLowerCase();
    const isOwner =
      payload?.email_verified === true &&
      (email?.endsWith('@gmail.com') || Boolean(payload.hd));
    if (!payload || !email || !isOwner) {
      throw new CustomException(
        HttpStatus.BAD_REQUEST,
        'GOOGLE_EMAIL_NOT_TRUSTED',
        'Không dùng được email của tài khoản Google này. Vui lòng đăng ký bằng mã xác thực',
      );
    }
    return {
      googleId: payload.sub,
      email,
      fullName: (payload.name?.trim() || email.split('@')[0]).slice(
        0,
        MAX_NAME_LENGTH,
      ),
    };
  }

  private async readPayload(
    credential: string,
    clientId: string,
  ): Promise<TokenPayload | undefined> {
    try {
      const ticket = await this.client.verifyIdToken({
        idToken: credential,
        audience: clientId,
      });
      return ticket.getPayload();
    } catch (error) {
      this.logger.warn(
        `Mã đăng nhập Google không hợp lệ: ${error instanceof Error ? error.message : String(error)}`,
      );
      throw new CustomException(
        HttpStatus.UNAUTHORIZED,
        'GOOGLE_LOGIN_FAILED',
        'Đăng nhập Google không thành công, vui lòng thử lại',
      );
    }
  }
}
