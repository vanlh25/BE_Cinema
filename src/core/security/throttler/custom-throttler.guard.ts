import {
  ExecutionContext,
  HttpStatus,
  Inject,
  Injectable,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { ThrottlerGuard, ThrottlerLimitDetail } from '@nestjs/throttler';
import { ENV_VARS } from '../../../constants/env.constants';
import { CustomException } from '../../exceptions/custom.exception';
import type { IJwtPayload } from '../jwt/jwt-payload.interface';
import type { IThrottledRequest } from './client-limit';

const BEARER_PREFIX = 'Bearer ';

/**
 * Giới hạn tốc độ theo tài khoản nếu đã đăng nhập, còn lại theo IP.
 * Nhờ vậy nhiều quầy vé chung một mạng không chặn lẫn nhau.
 */
@Injectable()
export class CustomThrottlerGuard extends ThrottlerGuard {
  @Inject(JwtService)
  private readonly jwtService: JwtService;

  @Inject(ConfigService)
  private readonly configService: ConfigService;

  override async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() === 'http') {
      // Gán trước vì hạn mức của từng route phụ thuộc người gọi là ai
      const request = context.switchToHttp().getRequest<IThrottledRequest>();
      request.throttleUserId = await this.readVerifiedUserId(request);
    }
    return super.canActivate(context);
  }

  protected override getTracker(request: IThrottledRequest): Promise<string> {
    return Promise.resolve(
      request.throttleUserId
        ? `user:${request.throttleUserId}`
        : `ip:${request.ip}`,
    );
  }

  /**
   * SECURITY: phải kiểm chữ ký, nếu chỉ giải mã thì kẻ xấu tự chế token với mã người dùng khác nhau
   * để có hạn mức mới mỗi lần gọi. Token sai hoặc hết hạn thì đếm theo IP.
   */
  private async readVerifiedUserId(
    request: IThrottledRequest,
  ): Promise<number | undefined> {
    const header = request.headers.authorization;
    if (!header?.startsWith(BEARER_PREFIX)) {
      return undefined;
    }
    try {
      const payload = await this.jwtService.verifyAsync<IJwtPayload>(
        header.slice(BEARER_PREFIX.length).trim(),
        { secret: this.configService.get<string>(ENV_VARS.JWT_ACCESS_SECRET) },
      );
      return payload.userId;
    } catch {
      return undefined;
    }
  }

  protected override throwThrottlingException(
    _context: ExecutionContext,
    _throttlerLimitDetail: ThrottlerLimitDetail,
  ): Promise<void> {
    return Promise.reject(
      new CustomException(
        HttpStatus.TOO_MANY_REQUESTS,
        'TOO_MANY_REQUESTS',
        'Yêu cầu quá nhiều lần, vui lòng thử lại sau.',
      ),
    );
  }
}
