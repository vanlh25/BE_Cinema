import { Request } from 'express';
import { EUserRole, EUserStatus } from '../../../module/users/enums/user.enum';

export type JwtTokenType = 'access' | 'refresh';

export interface IJwtPayload {
  userId: number;
  version: number;
  jti: string;
  tokenType: JwtTokenType;
  iat?: number;
  exp?: number;
}

export interface IAuthenticatedUser {
  id: number;
  email: string;
  fullName: string;
  role: EUserRole;
  status: EUserStatus;
  loyaltyPoints: number;
  // Rạp nhân viên phụ trách, chỉ có ý nghĩa với vai trò STAFF
  cinemaId?: number | null;
  jti?: string;
  tokenExp?: number;
  // Phiên khách còn trên cùng trình duyệt, chỉ có ở các API đặt vé
  guestSessionId?: string;
}

export interface IAuthenticatedRequest extends Request {
  user: IAuthenticatedUser;
}

export interface IOptionalAuthenticatedRequest extends Request {
  user?: IAuthenticatedUser;
}
