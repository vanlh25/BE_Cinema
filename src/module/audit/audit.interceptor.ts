import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import { Observable, tap } from 'rxjs';
import type { IOptionalAuthenticatedRequest } from '../../core/security/jwt/jwt-payload.interface';
import { EUserRole } from '../users/enums/user.enum';
import { AUDIT_ACTIONS } from './audit-actions';
import { pickAuditDetails } from './audit-details';
import { AuditService } from './audit.service';

const AUDITED_ROLES = [EUserRole.ADMIN, EUserRole.STAFF];

/** Ghi nhật ký sau khi thao tác của quản lý hoặc nhân viên thành công; thao tác lỗi không ghi. */
@Injectable()
export class AuditInterceptor implements NestInterceptor {
  constructor(private readonly auditService: AuditService) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== 'http') {
      return next.handle();
    }
    const request = context
      .switchToHttp()
      .getRequest<IOptionalAuthenticatedRequest>();
    const { user } = request;
    const route = request.route as { path?: string } | undefined;
    const action = AUDIT_ACTIONS[`${request.method} ${route?.path ?? ''}`];
    if (!action || !user || !AUDITED_ROLES.includes(user.role)) {
      return next.handle();
    }

    return next.handle().pipe(
      tap((response) => {
        // Không chờ ghi xong để nhật ký không làm chậm thao tác
        void this.auditService.record({
          actorId: user.id,
          actorName: user.fullName || user.email,
          actorRole: user.role,
          area: action.area,
          action: action.label,
          targetId: this.findTarget(request.params, response),
          details: pickAuditDetails(request.body),
          ipAddress: request.ip ?? null,
        });
      }),
    );
  }

  /** Mã trên đường dẫn; khi thêm mới thì lấy mã của bản ghi vừa tạo. */
  private findTarget(
    params: Record<string, string | string[]>,
    response: unknown,
  ): string | null {
    const ids = Object.values(params).flat();
    if (ids.length > 0) {
      return ids.join(' / ').slice(0, 80);
    }
    const data = (response as { data?: { id?: unknown } } | undefined)?.data;
    return typeof data?.id === 'number' ? String(data.id) : null;
  }
}
