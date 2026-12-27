import {
  BookingActor,
  isGuest,
  SeatOwner,
} from '../../../core/security/guest/booking-actor';
import type { Booking } from '../entities/booking.entity';

/** Chủ đơn: người mua, nhân viên tạo đơn, hoặc trình duyệt đã đặt đơn khi chưa đăng nhập. */
export function isBookingOwner(booking: Booking, actor: BookingActor): boolean {
  const isSameSession =
    Boolean(actor.guestSessionId) &&
    booking.guestSessionId === actor.guestSessionId;
  if (isGuest(actor)) {
    return isSameSession;
  }
  return (
    isSameSession || booking.userId === actor.id || booking.staffId === actor.id
  );
}

/** Người đang giữ khóa ghế trên Redis; đơn của khách giữ bằng phiên khách kể cả khi sau đó có tài khoản. */
export function getSeatLockOwner(booking: Booking): SeatOwner | null {
  return booking.staffId ?? booking.guestSessionId ?? booking.userId ?? null;
}

/** Nơi nhận email của đơn; cần nạp kèm quan hệ user. */
export function getBookingContact(
  booking: Booking,
): { email: string; name: string } | null {
  if (booking.guestEmail) {
    return {
      email: booking.guestEmail,
      name: booking.guestName ?? booking.guestEmail,
    };
  }
  return booking.user?.email
    ? {
        email: booking.user.email,
        name: booking.user.fullName || booking.user.email,
      }
    : null;
}

/** Đường dẫn mở đơn trên web: khách không tài khoản dùng trang tra cứu vé. */
export function getBookingPath(booking: Booking): string {
  return booking.userId
    ? `/account/bookings/${booking.id}`
    : `/ticket-lookup?code=${encodeURIComponent(booking.bookingCode)}`;
}

/** Vé mua khi chưa có tài khoản không được cộng điểm, kể cả khi sau này được nhập vào tài khoản. */
export function canEarnPoints(booking: Booking): boolean {
  return Boolean(booking.userId) && !booking.guestEmail;
}
