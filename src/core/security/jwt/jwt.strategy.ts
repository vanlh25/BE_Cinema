import { HttpStatus, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PassportStrategy } from '@nestjs/passport';
import { Request } from 'express';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { DataSource } from 'typeorm';
import { ENV_VARS } from '../../../constants/env.constants';
import { User } from '../../../module/users/entities/user.entity';
import { EUserStatus } from '../../../module/users/enums/user.enum';
import { RedisService } from '../../../module/redis/redis.service';
import { CustomException } from '../../exceptions/custom.exception';
import { IAuthenticatedUser, IJwtPayload } from './jwt-payload.interface';

/**
 * Chiến lược xác thực Access Token JWT kết hợp kiểm tra Redis blacklist,
 * tokenVersion và trạng thái khóa tài khoản trong PostgreSQL.
 */
@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(
    private readonly configService: ConfigService,
    private readonly dataSource: DataSource,
    private readonly redisService: RedisService,
  ) {
    const accessSecret = configService.get<string>(ENV_VARS.JWT_ACCESS_SECRET);
    if (!accessSecret) {
      throw new Error('Thiếu cấu hình JWT_ACCESS_SECRET trong biến môi trường');
    }

    super({
      // Ưu tiên đọc Access Token từ Authorization Bearer header (tương thích ngược với cookie cũ nếu còn)
      jwtFromRequest: ExtractJwt.fromExtractors([
        ExtractJwt.fromAuthHeaderAsBearerToken(),
        (request: Request): string | null => {
          const cookies = request?.cookies as
            Record<string, string> | undefined;
          return cookies?.accessToken ?? null;
        },
      ]),
      ignoreExpiration: false,
      secretOrKey: accessSecret,
    });
  }

  /**
   * Xác minh payload Access Token hợp lệ, chưa bị thu hồi và tài khoản đang hoạt động.
   *
   * @param payload Dữ liệu giải mã từ JWT Access Token
   * @returns Thông tin người dùng đã rút gọn gắn vào req.user
   * @throws CustomException (401) Khi token sai loại, đã bị thu hồi hoặc hết hiệu lực phiên
   * @throws CustomException (403) Khi tài khoản đã bị quản trị viên khóa
   */
  async validate(payload: IJwtPayload): Promise<IAuthenticatedUser> {
    // Bước 1: Chặn sử dụng Refresh Token hoặc payload thiếu thông tin cốt lõi để gọi API bảo vệ
    if (
      !payload ||
      !payload.userId ||
      (payload.tokenType && payload.tokenType !== 'access')
    ) {
      throw new CustomException(
        HttpStatus.UNAUTHORIZED,
        'INVALID_TOKEN',
        'Token xác thực không hợp lệ',
      );
    }

    // Bước 2: Kiểm tra jti của Access Token có nằm trong danh sách thu hồi trên Redis hay không
    if (payload.jti) {
      const isBlacklisted = await this.redisService.isAccessTokenBlacklisted(
        payload.jti,
      );
      if (isBlacklisted) {
        throw new CustomException(
          HttpStatus.UNAUTHORIZED,
          'TOKEN_REVOKED',
          'Phiên đăng nhập đã hết hiệu lực, vui lòng đăng nhập lại',
        );
      }
    }

    // Bước 3: Đọc các cột cốt lõi (gồm cả tokenVersion đang ẩn mặc định) từ PostgreSQL để đối chiếu
    const user = await this.dataSource
      .getRepository(User)
      .createQueryBuilder('user')
      .select([
        'user.id',
        'user.email',
        'user.fullName',
        'user.role',
        'user.status',
        'user.loyaltyPoints',
        'user.cinemaId',
        'user.tokenVersion',
      ])
      .where('user.id = :id', { id: payload.userId })
      .getOne();

    if (!user || user.tokenVersion !== payload.version) {
      throw new CustomException(
        HttpStatus.UNAUTHORIZED,
        'SESSION_EXPIRED',
        'Phiên đăng nhập đã hết hạn, vui lòng đăng nhập lại',
      );
    }

    // Bước 4: Chặn toàn bộ truy cập ngay lập tức nếu tài khoản đã bị khóa
    if (user.status === EUserStatus.BLOCKED) {
      throw new CustomException(
        HttpStatus.FORBIDDEN,
        'ACCOUNT_BLOCKED',
        'Tài khoản của bạn đã bị khóa, vui lòng liên hệ quản trị viên',
      );
    }

    return {
      id: user.id,
      email: user.email,
      fullName: user.fullName,
      role: user.role,
      status: user.status,
      loyaltyPoints: user.loyaltyPoints,
      cinemaId: user.cinemaId,
      jti: payload.jti,
      tokenExp: payload.exp,
    };
  }
}
