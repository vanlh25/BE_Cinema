import { Injectable } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { IAuthenticatedUser } from './jwt-payload.interface';

/**
 * Guard xác thực JWT tùy chọn: nếu có token hợp lệ thì gắn req.user, ngược lại vẫn cho phép đi tiếp như khách vãng lai.
 */
@Injectable()
export class OptionalJwtAuthGuard extends AuthGuard('jwt') {
  override handleRequest<TUser = IAuthenticatedUser | undefined>(
    _err: unknown,
    user: TUser | false | null,
  ): TUser {
    return (user || undefined) as TUser;
  }
}
