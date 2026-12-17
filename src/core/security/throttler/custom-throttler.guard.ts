import { ExecutionContext, HttpStatus, Injectable } from '@nestjs/common';
import { ThrottlerGuard, ThrottlerLimitDetail } from '@nestjs/throttler';
import { CustomException } from '../../exceptions/custom.exception';

/**
 * Guard giới hạn tốc độ truy cập trả về lỗi chuẩn CustomException (429).
 */
@Injectable()
export class CustomThrottlerGuard extends ThrottlerGuard {
  protected override throwThrottlingException(
    _context: ExecutionContext,
    _throttlerLimitDetail: ThrottlerLimitDetail,
  ): Promise<void> {
    return Promise.reject(
      new CustomException(
        HttpStatus.TOO_MANY_REQUESTS,
        'TOO_MANY_REQUESTS',
        'Yêu cầu quá nhiều lần, vui lòng thử lại sau.',
      ),
    );
  }
}
