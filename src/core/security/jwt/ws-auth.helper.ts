import { JwtService } from '@nestjs/jwt';
import type { DefaultEventsMap, Socket } from 'socket.io';
import { DataSource } from 'typeorm';
import { User } from '../../../module/users/entities/user.entity';
import { EUserStatus } from '../../../module/users/enums/user.enum';
import { RedisService } from '../../../module/redis/redis.service';
import { IAuthenticatedUser, IJwtPayload } from './jwt-payload.interface';

interface ISocketUserData {
  user?: IAuthenticatedUser;
  joinedShowtimes?: Set<number>;
}

export type ISocketWithUser = Socket<
  DefaultEventsMap,
  DefaultEventsMap,
  DefaultEventsMap,
  ISocketUserData
>;

/**
 * Đọc danh sách domain Frontend được phép kết nối CORS từ biến môi trường FRONTEND_URL.
 *
 * @returns Mảng origin hợp lệ (mặc định http://localhost:5173)
 */
export function getAllowedCorsOrigins(): string[] {
  const rawOrigins = process.env.FRONTEND_URL;
  if (!rawOrigins) {
    return ['http://localhost:5173'];
  }
  return rawOrigins
    .split(',')
    .map((origin) => origin.trim())
    .filter((origin) => origin.length > 0);
}

/**
 * Trích xuất Access Token từ handshake của kết nối Socket.IO (ưu tiên handshake.auth.token,
 * kế đến header Authorization Bearer).
 *
 * @param client Kết nối Socket.IO từ trình duyệt
 * @returns Chuỗi JWT Access Token hoặc null nếu client không gửi token
 */
export function extractSocketAccessToken(client: Socket): string | null {
  const authToken: unknown = client.handshake.auth?.token;
  if (typeof authToken === 'string' && authToken.trim().length > 0) {
    return authToken.startsWith('Bearer ')
      ? authToken.slice(7).trim()
      : authToken.trim();
  }

  const authHeader = client.handshake.headers?.authorization;
  if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    return token.length > 0 ? token : null;
  }

  return null;
}

/**
 * Xác thực Access Token JWT cho kết nối WebSocket kèm kiểm tra Redis blacklist,
 * tokenVersion và trạng thái tài khoản ACTIVE trong PostgreSQL.
 *
 * @param token Chuỗi JWT Access Token
 * @param accessSecret Bí mật ký Access Token
 * @param jwtService Service giải mã JWT của NestJS
 * @param redisService Service kiểm tra blacklist trên Redis
 * @param dataSource Nguồn kết nối TypeORM tới PostgreSQL
 * @returns Thông tin người dùng hợp lệ hoặc null nếu token không hợp lệ/đã thu hồi
 */
export async function verifySocketAccessToken(
  token: string,
  accessSecret: string,
  jwtService: JwtService,
  redisService: RedisService,
  dataSource: DataSource,
): Promise<IAuthenticatedUser | null> {
  try {
    // Bước 1: Giải mã và xác minh chữ ký số, hạn dùng cũng như loại token phải là 'access'
    const payload = await jwtService.verifyAsync<IJwtPayload>(token, {
      secret: accessSecret,
    });

    if (
      !payload?.userId ||
      (payload.tokenType && payload.tokenType !== 'access')
    ) {
      return null;
    }

    // Bước 2: Từ chối nếu Access Token đã bị đưa vào danh sách thu hồi trên Redis
    if (payload.jti) {
      const isBlacklisted = await redisService.isAccessTokenBlacklisted(
        payload.jti,
      );
      if (isBlacklisted) {
        return null;
      }
    }

    // Bước 3: Đối chiếu tokenVersion và trạng thái tài khoản trực tiếp từ PostgreSQL
    const user = await dataSource
      .getRepository(User)
      .createQueryBuilder('user')
      .select([
        'user.id',
        'user.email',
        'user.fullName',
        'user.role',
        'user.status',
        'user.loyaltyPoints',
        'user.tokenVersion',
      ])
      .where('user.id = :id', { id: payload.userId })
      .getOne();

    if (
      !user ||
      user.tokenVersion !== payload.version ||
      user.status === EUserStatus.BLOCKED
    ) {
      return null;
    }

    return {
      id: user.id,
      email: user.email,
      fullName: user.fullName,
      role: user.role,
      status: user.status,
      loyaltyPoints: user.loyaltyPoints,
      jti: payload.jti,
      tokenExp: payload.exp,
    };
  } catch {
    return null;
  }
}
