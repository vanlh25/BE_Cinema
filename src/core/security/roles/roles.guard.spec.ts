import { ExecutionContext, HttpStatus } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { CustomException } from '../../exceptions/custom.exception';
import { EUserRole, EUserStatus } from '../../../module/users/enums/user.enum';
import { RolesGuard } from './roles.guard';

describe('RolesGuard', () => {
  let guard: RolesGuard;
  let reflector: { getAllAndOverride: jest.Mock };

  const createExecutionContext = (user?: {
    id: number;
    role: EUserRole;
    status: EUserStatus;
  }): ExecutionContext =>
    ({
      getHandler: jest.fn(),
      getClass: jest.fn(),
      switchToHttp: () => ({
        getRequest: () => ({ user }),
      }),
    }) as unknown as ExecutionContext;

  beforeEach(() => {
    reflector = {
      getAllAndOverride: jest.fn(),
    };
    guard = new RolesGuard(reflector as unknown as Reflector);
  });

  it('cho phép truy cập khi route không yêu cầu vai trò cụ thể', () => {
    reflector.getAllAndOverride.mockReturnValue(undefined);
    expect(guard.canActivate(createExecutionContext())).toBe(true);
  });

  it('ném 401 UNAUTHORIZED khi route yêu cầu role nhưng request chưa xác thực', () => {
    reflector.getAllAndOverride.mockReturnValue([EUserRole.ADMIN]);

    expect(() => guard.canActivate(createExecutionContext(undefined))).toThrow(
      CustomException,
    );

    try {
      guard.canActivate(createExecutionContext(undefined));
    } catch (error) {
      expect((error as CustomException).getStatus()).toBe(
        HttpStatus.UNAUTHORIZED,
      );
    }
  });

  it('ném 403 FORBIDDEN khi CUSTOMER cố truy cập route chỉ dành cho ADMIN', () => {
    reflector.getAllAndOverride.mockReturnValue([EUserRole.ADMIN]);
    const ctx = createExecutionContext({
      id: 1,
      role: EUserRole.CUSTOMER,
      status: EUserStatus.ACTIVE,
    });

    try {
      guard.canActivate(ctx);
      fail('Kỳ vọng phải ném CustomException 403');
    } catch (error) {
      expect(error).toBeInstanceOf(CustomException);
      expect((error as CustomException).getStatus()).toBe(HttpStatus.FORBIDDEN);
    }
  });

  it('trả true khi vai trò hợp lệ', () => {
    reflector.getAllAndOverride.mockReturnValue([
      EUserRole.ADMIN,
      EUserRole.STAFF,
    ]);
    const ctx = createExecutionContext({
      id: 2,
      role: EUserRole.STAFF,
      status: EUserStatus.ACTIVE,
    });

    expect(guard.canActivate(ctx)).toBe(true);
  });
});
