import { createHash } from 'crypto';
import { Request } from 'express';
import { IAuthenticatedUser } from '../jwt/jwt-payload.interface';

export const GUEST_SESSION_COOKIE = 'guestSession';
const GUEST_TOKEN_REGEX = /^[a-f0-9]{64}$/;

/** Người mua không có tài khoản, nhận diện bằng cookie phiên khách. */
export interface IGuestActor {
  role: 'GUEST';
  guestSessionId: string;
}

export type BookingActor = IAuthenticatedUser | IGuestActor;

// Chủ giữ ghế: số là ID tài khoản, chuỗi là mã phiên khách
export type SeatOwner = number | string;

export interface IBookingActorRequest extends Request {
  user?: IAuthenticatedUser;
  guest?: IGuestActor;
}

export function isGuest(actor: BookingActor): actor is IGuestActor {
  return actor.role === 'GUEST';
}

export function toSeatOwner(actor: BookingActor): SeatOwner {
  return isGuest(actor) ? actor.guestSessionId : actor.id;
}

/** Điều kiện truy vấn ghế theo đúng loại chủ giữ, không bao giờ trả điều kiện rỗng. */
export function seatOwnerWhere(
  owner: SeatOwner,
): { userId: number } | { guestSessionId: string } {
  return typeof owner === 'number'
    ? { userId: owner }
    : { guestSessionId: owner };
}

/** SECURITY: chỉ lưu bản băm nên người đọc được database hay Redis cũng không giả được phiên khách. */
export function hashGuestToken(token: string): string {
  return `g_${createHash('sha256').update(token).digest('hex')}`;
}

/** Đọc phiên khách từ cookie, bỏ qua giá trị sai định dạng. */
export function readGuestSessionId(request: Request): string | null {
  const cookies = request.cookies as Record<string, unknown> | undefined;
  const token = cookies?.[GUEST_SESSION_COOKIE];
  return typeof token === 'string' && GUEST_TOKEN_REGEX.test(token)
    ? hashGuestToken(token)
    : null;
}
