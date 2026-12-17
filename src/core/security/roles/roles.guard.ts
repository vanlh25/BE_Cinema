import {
  CanActivate,
  ExecutionContext,
  HttpStatus,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { EUserRole } from '../../../module/users/enums/user.enum';
import { CustomException } from '../../exceptions/custom.exception';
import { IOptionalAuthenticatedRequest } from '../jwt/jwt-payload.interface';
import { ROLES_KEY } from './roles.decorator';

/**
 * Guard kiểm tra phân quyền vai trò (RBAC) dựa trên metadata @Roles(...).
 */
@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const requiredRoles = this.reflector.getAllAndOverride<EUserRole[]>(
      ROLES_KEY,
      [context.getHandler(), context.getClass()],
    );

    if (!requiredRoles || requiredRoles.length === 0) {
      return true;
    }

    const request = context
      .switchToHttp()
      .getRequest<IOptionalAuthenticatedRequest>();
    const user = request.user;

    // Trả 401 khi route yêu cầu role nhưng request chưa qua xác thực
    if (!user) {
      throw new CustomException(
        HttpStatus.UNAUTHORIZED,
        'UNAUTHORIZED',
        'Vui lòng đăng nhập để tiếp tục',
      );
    }

    // Trả 403 khi vai trò hiện tại không nằm trong danh sách cho phép
    if (!requiredRoles.includes(user.role)) {
      throw new CustomException(
        HttpStatus.FORBIDDEN,
        'FORBIDDEN',
        'Bạn không có quyền thực hiện thao tác này',
      );
    }

    return true;
  }
}
