import { ExecutionContext, Injectable } from '@nestjs/common';
import { JwtAuthGuard } from '../jwt/jwt-auth.guard';
import { IBookingActorRequest, readGuestSessionId } from './booking-actor';

/**
 * Cho cả tài khoản và khách chưa đăng nhập đi qua.
 * Có gửi token thì token phải hợp lệ, không được âm thầm coi người hết phiên là khách.
 */
@Injectable()
export class BookingActorGuard extends JwtAuthGuard {
  override async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<IBookingActorRequest>();
    const cookies = request.cookies as Record<string, unknown> | undefined;
    const guestSessionId = readGuestSessionId(request);

    if (request.headers.authorization || cookies?.accessToken) {
      await super.canActivate(context);
      // Khách vừa đăng nhập vẫn mở được đơn đã tạo trước đó trên cùng trình duyệt
      if (request.user && guestSessionId) {
        request.user.guestSessionId = guestSessionId;
      }
      return true;
    }

    if (guestSessionId) {
      request.guest = { role: 'GUEST', guestSessionId };
    }
    return true;
  }
}
