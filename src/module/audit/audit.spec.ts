import 'reflect-metadata';
import { CallHandler, ExecutionContext, RequestMethod } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { readdirSync } from 'fs';
import { join } from 'path';
import { firstValueFrom, of, throwError } from 'rxjs';
import { ROLES_KEY } from '../../core/security/roles/roles.decorator';
import { EUserRole } from '../users/enums/user.enum';
import { AUDIT_ACTIONS, UNAUDITED_ROUTES } from './audit-actions';
import { pickAuditDetails } from './audit-details';
import { AuditInterceptor } from './audit.interceptor';
import { AuditService } from './audit.service';

type Handler = (...args: unknown[]) => unknown;

/** Mọi đường dẫn ghi dữ liệu trong mã nguồn, kèm vai trò bắt buộc. */
function findWriteRoutes(): Array<{ route: string; roles: EUserRole[] }> {
  const root = join(__dirname, '..');
  const files = readdirSync(root, { recursive: true, encoding: 'utf8' }).filter(
    (file) => file.endsWith('.controller.ts'),
  );
  return files.flatMap((file) => {
    const exported = Object.values(
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      require(join(root, file)) as Record<string, { prototype: object }>,
    );
    return exported.flatMap((controller) => {
      const prefix = Reflect.getMetadata(PATH_METADATA, controller) as string;
      const prototype = controller.prototype as Record<string, Handler>;
      return Object.getOwnPropertyNames(prototype).flatMap((name) => {
        const handler = prototype[name];
        const method = Reflect.getMetadata(METHOD_METADATA, handler) as
          RequestMethod | undefined;
        if (method === undefined || method === RequestMethod.GET) return [];
        const path = Reflect.getMetadata(PATH_METADATA, handler) as string;
        const roles = (Reflect.getMetadata(ROLES_KEY, handler) ??
          Reflect.getMetadata(ROLES_KEY, controller) ??
          []) as EUserRole[];
        const fullPath = [prefix, path]
          .map((part) => part.replace(/^\/|\/$/g, ''))
          .filter(Boolean)
          .join('/');
        return [{ route: `${RequestMethod[method]} /${fullPath}`, roles }];
      });
    });
  });
}

describe('audit log', () => {
  it('names every write route of managers and staff', () => {
    const routes = findWriteRoutes();
    const missing = routes
      .filter(({ roles }) => roles.length > 0)
      .map(({ route }) => route)
      .filter(
        (route) => !AUDIT_ACTIONS[route] && !UNAUDITED_ROUTES.includes(route),
      );
    expect(missing).toEqual([]);

    // Đổi tên đường dẫn mà quên sửa bảng tên thì thao tác âm thầm không được ghi
    const known = new Set(routes.map(({ route }) => route));
    expect(Object.keys(AUDIT_ACTIONS).filter((r) => !known.has(r))).toEqual([]);
  });

  it('never stores passwords, codes or guest details', () => {
    expect(
      pickAuditDetails({
        fullName: 'A'.repeat(300),
        newPassword: 'x',
        otp: '123456',
        guest: { phone: '0900000000' },
        cinemaId: 2,
        seatIds: [1, 2],
        cells: [{ row: 'A' }],
      }),
    ).toEqual({
      fullName: 'A'.repeat(200),
      cinemaId: 2,
      seatIds: [1, 2],
      cells: '1 mục',
    });
    expect(pickAuditDetails(undefined)).toEqual({});
  });

  describe('interceptor', () => {
    const record = jest.fn().mockResolvedValue(undefined);
    const interceptor = new AuditInterceptor({
      record,
    } as unknown as AuditService);
    const run = (
      role: EUserRole,
      next: CallHandler,
      path = '/movies/create-movie',
    ) =>
      firstValueFrom(
        interceptor.intercept(
          {
            getType: () => 'http',
            switchToHttp: () => ({
              getRequest: () => ({
                method: 'POST',
                route: { path },
                params: {},
                body: { name: 'Phim' },
                ip: '127.0.0.1',
                user: { id: 1, fullName: 'Quản lý', role },
              }),
            }),
          } as unknown as ExecutionContext,
          next,
        ),
      );
    const success = { handle: () => of({ data: { id: 12 } }) };

    beforeEach(() => record.mockClear());

    it('records who did what after it worked', async () => {
      await run(EUserRole.ADMIN, success);
      expect(record).toHaveBeenCalledWith(
        expect.objectContaining({
          actorId: 1,
          action: 'Thêm phim',
          targetId: '12',
          details: { name: 'Phim' },
        }),
      );
    });

    it('skips customers, unknown routes and failed actions', async () => {
      await run(EUserRole.CUSTOMER, success);
      await run(EUserRole.ADMIN, success, '/bookings/staff/quote');
      await expect(
        run(EUserRole.ADMIN, {
          handle: () => throwError(() => new Error('x')),
        }),
      ).rejects.toThrow('x');
      expect(record).not.toHaveBeenCalled();
    });
  });
});
