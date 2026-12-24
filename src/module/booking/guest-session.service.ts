import { HttpStatus, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomBytes } from 'crypto';
import type { Response } from 'express';
import { CustomException } from '../../core/exceptions/custom.exception';
import {
  GUEST_SESSION_COOKIE,
  hashGuestToken,
  IGuestActor,
} from '../../core/security/guest/booking-actor';
import { RedisService } from '../redis/redis.service';

const GUEST_TOKEN_BYTES = 32;
const GUEST_SESSION_TTL_MS = 24 * 60 * 60 * 1000;
// Đủ cho một nhóm bạn dùng chung mạng, nhưng chặn việc đổi phiên liên tục để ôm ghế
const MAX_SESSIONS_PER_IP = 20;
const SESSION_WINDOW_SECONDS = 10 * 60;

/** Cấp phiên cho khách chưa đăng nhập khi họ giữ ghế lần đầu. */
@Injectable()
export class GuestSessionService {
  constructor(
    private readonly redisService: RedisService,
    private readonly configService: ConfigService,
  ) {}

  /**
   * Tạo phiên khách mới và gắn vào cookie HttpOnly.
   *
   * @param ip Địa chỉ mạng của khách, dùng để giới hạn số phiên
   * @param res Phản hồi để gắn cookie
   * @throws CustomException (429) Khi một địa chỉ mạng tạo quá nhiều phiên
   */
  async start(ip: string, res: Response): Promise<IGuestActor> {
    const count = await this.redisService.incrementWithTtl(
      `guest-session:ip:${ip}`,
      SESSION_WINDOW_SECONDS,
    );
    if (count > MAX_SESSIONS_PER_IP) {
      throw new CustomException(
        HttpStatus.TOO_MANY_REQUESTS,
        'TOO_MANY_REQUESTS',
        'Có quá nhiều lượt đặt vé từ mạng này, vui lòng đăng nhập hoặc thử lại sau',
      );
    }

    const token = randomBytes(GUEST_TOKEN_BYTES).toString('hex');
    res.cookie(GUEST_SESSION_COOKIE, token, {
      httpOnly: true,
      secure: this.configService.get<string>('NODE_ENV') === 'production',
      sameSite: 'lax',
      path: '/',
      maxAge: GUEST_SESSION_TTL_MS,
    });
    return { role: 'GUEST', guestSessionId: hashGuestToken(token) };
  }
}
