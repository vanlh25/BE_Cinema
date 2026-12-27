import { HttpStatus, Injectable } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { CustomException } from '../../exceptions/custom.exception';
import { IAuthenticatedUser } from './jwt-payload.interface';

/**
 * Guard bắt buộc xác thực JWT và chuẩn hóa mọi lỗi xác thực về CustomException (401).
 */
@Injectable()
export class JwtAuthGuard extends AuthGuard('jwt') {
  override handleRequest<TUser = IAuthenticatedUser>(
    err: unknown,
    user: TUser | false | null,
  ): TUser {
    // Giữ nguyên CustomException nếu JwtStrategy đã ném lỗi chi tiết (vd: ACCOUNT_BLOCKED, TOKEN_REVOKED)
    if (err instanceof CustomException) {
      throw err;
    }

    if (err || !user) {
      throw new CustomException(
        HttpStatus.UNAUTHORIZED,
        'UNAUTHORIZED',
        'Vui lòng đăng nhập để tiếp tục',
      );
    }

    return user;
  }
}
