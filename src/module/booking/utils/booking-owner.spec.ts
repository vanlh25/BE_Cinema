import type { IAuthenticatedUser } from '../../../core/security/jwt/jwt-payload.interface';
import type { Booking } from '../entities/booking.entity';
import {
  canEarnPoints,
  getBookingContact,
  getBookingPath,
  getSeatLockOwner,
  isBookingOwner,
} from './booking-owner';
import { normalizeVietnamPhone } from './vietnam-phone';

const booking = (value: object) => value as Booking;
const user = (value: object) =>
  ({ role: 'CUSTOMER', ...value }) as IAuthenticatedUser;

describe('booking-owner', () => {
  const guestOrder = booking({
    id: 5,
    bookingCode: 'BK-1',
    guestSessionId: 'g_a',
    guestEmail: 'a@example.com',
    guestName: 'A',
  });

  it('nhận đúng chủ đơn theo phiên khách, tài khoản và nhân viên', () => {
    const guest = (id: string) =>
      ({ role: 'GUEST', guestSessionId: id }) as const;
    expect(isBookingOwner(guestOrder, guest('g_a'))).toBe(true);
    expect(isBookingOwner(guestOrder, guest('g_b'))).toBe(false);
    // Đăng nhập sau khi đặt trên cùng trình duyệt vẫn mở được đơn
    expect(
      isBookingOwner(guestOrder, user({ id: 1, guestSessionId: 'g_a' })),
    ).toBe(true);
    expect(isBookingOwner(guestOrder, user({ id: 1 }))).toBe(false);
  });

  it('đơn của tài khoản không khớp với khách chưa có phiên', () => {
    const accountOrder = booking({ userId: 3, guestSessionId: null });
    expect(
      isBookingOwner(accountOrder, { role: 'GUEST', guestSessionId: '' }),
    ).toBe(false);
  });

  it('vé nhập vào tài khoản sau vẫn không được cộng điểm', () => {
    expect(canEarnPoints(booking({ userId: 3 }))).toBe(true);
    expect(canEarnPoints(booking({ ...guestOrder, userId: 3 }))).toBe(false);
  });

  it('khóa ghế của đơn khách vẫn theo phiên khách sau khi có tài khoản', () => {
    expect(getSeatLockOwner(booking({ ...guestOrder, userId: 3 }))).toBe('g_a');
    expect(getSeatLockOwner(booking({ userId: 3 }))).toBe(3);
  });

  it('gửi email và đường dẫn đúng loại người mua', () => {
    expect(getBookingContact(guestOrder)).toEqual({
      email: 'a@example.com',
      name: 'A',
    });
    expect(getBookingPath(guestOrder)).toBe('/ticket-lookup?code=BK-1');
    expect(getBookingPath(booking({ id: 5, userId: 3 }))).toBe(
      '/account/bookings/5',
    );
  });

  it.each([
    ['+84 901.234.567', '0901234567'],
    ['84901234567', '0901234567'],
    ['090-123-4567', '0901234567'],
  ])('chuẩn hóa số %s', (input, expected) => {
    expect(normalizeVietnamPhone(input)).toBe(expected);
  });
});
