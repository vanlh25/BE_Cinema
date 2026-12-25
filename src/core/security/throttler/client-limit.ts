import type { ExecutionContext } from '@nestjs/common';
import type { Request } from 'express';

export interface IThrottledRequest extends Request {
  // Do CustomThrottlerGuard gán sau khi kiểm chữ ký Access Token
  throttleUserId?: number;
}

/**
 * Chọn hạn mức theo người gọi. Người đã đăng nhập được đếm riêng từng tài khoản;
 * khách chưa đăng nhập đếm theo IP nên cần mức rộng hơn vì cả rạp có thể chung một mạng.
 *
 * @param perUser Số lần mỗi phút của một tài khoản
 * @param perIp Số lần mỗi phút của tất cả khách chưa đăng nhập chung một IP
 */
export function limitByClient(perUser: number, perIp: number) {
  return (context: ExecutionContext): number => {
    const request = context.switchToHttp().getRequest<IThrottledRequest>();
    return request.throttleUserId ? perUser : perIp;
  };
}
