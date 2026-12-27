import {
  createParamDecorator,
  ExecutionContext,
  HttpStatus,
} from '@nestjs/common';
import { CustomException } from '../../exceptions/custom.exception';
import { BookingActor, IBookingActorRequest } from './booking-actor';

/** Tài khoản hoặc khách đang thao tác; dùng cùng BookingActorGuard. */
export const CurrentActor = createParamDecorator(
  (_data: unknown, context: ExecutionContext): BookingActor => {
    const request = context.switchToHttp().getRequest<IBookingActorRequest>();
    const actor = request.user ?? request.guest;
    if (!actor) {
      throw new CustomException(
        HttpStatus.UNAUTHORIZED,
        'UNAUTHORIZED',
        'Vui lòng chọn ghế hoặc đăng nhập để tiếp tục',
      );
    }
    return actor;
  },
);
