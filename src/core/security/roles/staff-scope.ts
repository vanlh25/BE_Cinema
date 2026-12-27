import { HttpStatus } from '@nestjs/common';
import { EUserRole } from '../../../module/users/enums/user.enum';
import { CustomException } from '../../exceptions/custom.exception';
import { IAuthenticatedUser } from '../jwt/jwt-payload.interface';

/**
 * Rạp mà nhân viên được phép thao tác.
 *
 * @returns null khi là quản lý (được làm ở mọi rạp), ngược lại là rạp được phân công
 * @throws CustomException (403) Khi nhân viên chưa được phân công rạp
 */
export function getStaffCinemaId(
  user: Pick<IAuthenticatedUser, 'role' | 'cinemaId'>,
): number | null {
  if (user.role === EUserRole.ADMIN) {
    return null;
  }
  if (!user.cinemaId) {
    throw new CustomException(
      HttpStatus.FORBIDDEN,
      'STAFF_CINEMA_REQUIRED',
      'Bạn chưa được phân công rạp, vui lòng liên hệ quản lý',
    );
  }
  return user.cinemaId;
}

/** Nhân viên của đúng rạp hoặc quản lý; mọi vai trò khác đều không được. */
export function canOperateCinema(
  user: { role: EUserRole | 'GUEST'; cinemaId?: number | null },
  cinemaId: number | undefined,
): boolean {
  return (
    user.role === EUserRole.ADMIN ||
    (user.role === EUserRole.STAFF &&
      cinemaId !== undefined &&
      user.cinemaId === cinemaId)
  );
}

/** Chặn nhân viên thao tác với dữ liệu của rạp khác. */
export function assertCinemaScope(
  user: Pick<IAuthenticatedUser, 'role' | 'cinemaId'>,
  cinemaId: number | undefined,
): void {
  const allowed = getStaffCinemaId(user);
  if (allowed !== null && allowed !== cinemaId) {
    throw new CustomException(
      HttpStatus.FORBIDDEN,
      'OTHER_CINEMA',
      'Bạn chỉ được thao tác trong rạp mình phụ trách',
    );
  }
}
