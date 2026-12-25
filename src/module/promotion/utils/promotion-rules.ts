import { HttpStatus } from '@nestjs/common';
import { CustomException } from '../../../core/exceptions/custom.exception';
import { toVietnamClock } from '../../pricing/utils/seat-price';
import { Promotion } from '../entities/promotion.entity';
import { EDiscountType } from '../enums/promotion.enum';

const WEEKDAY_NAMES = [
  'thứ Hai',
  'thứ Ba',
  'thứ Tư',
  'thứ Năm',
  'thứ Sáu',
  'thứ Bảy',
  'Chủ nhật',
];

export interface IPromotionShowtime {
  startTime: Date;
  cinemaId: number;
}

/** Mã chung thì ai cũng dùng được, mã riêng chỉ đúng khách được tặng. */
export function isPromotionOwnedBy(
  promotion: Pick<Promotion, 'ownerUserId'>,
  userId: number | null | undefined,
): boolean {
  return !promotion.ownerUserId || promotion.ownerUserId === userId;
}

/**
 * Kiểm tra mã có dùng được cho suất chiếu này không.
 *
 * @throws CustomException (400) Khi suất khác thứ hoặc khác rạp áp dụng
 */
export function assertPromotionFitsShowtime(
  promotion: Pick<Promotion, 'weekdays' | 'cinemaIds'>,
  showtime: IPromotionShowtime,
): void {
  const { weekdays, cinemaIds } = promotion;
  if (
    weekdays?.length &&
    !weekdays.includes(toVietnamClock(showtime.startTime).weekday)
  ) {
    const names = [...weekdays]
      .sort((a, b) => a - b)
      .map((day) => WEEKDAY_NAMES[day - 1])
      .join(', ');
    throw new CustomException(
      HttpStatus.BAD_REQUEST,
      'PROMOTION_DAY_MISMATCH',
      `Mã khuyến mãi chỉ dùng cho suất chiếu ${names}`,
    );
  }
  if (cinemaIds?.length && !cinemaIds.includes(showtime.cinemaId)) {
    throw new CustomException(
      HttpStatus.BAD_REQUEST,
      'PROMOTION_CINEMA_MISMATCH',
      'Mã khuyến mãi không áp dụng tại rạp này',
    );
  }
}

/** @throws CustomException (400) Khi tổng vé và bắp nước chưa đủ mức tối thiểu */
export function assertPromotionMinOrder(
  promotion: Pick<Promotion, 'minOrderAmount'>,
  subtotal: number,
): void {
  if (promotion.minOrderAmount && subtotal < promotion.minOrderAmount) {
    throw new CustomException(
      HttpStatus.BAD_REQUEST,
      'PROMOTION_MIN_ORDER',
      `Mã khuyến mãi cần đơn từ ${promotion.minOrderAmount.toLocaleString('vi-VN')}đ trở lên`,
    );
  }
}

/** Số tiền mã giảm cho đơn, không vượt trần của mã và không vượt giá trị đơn. */
export function calculatePromotionDiscount(
  promotion: Pick<
    Promotion,
    'discountType' | 'discountValue' | 'maxDiscountAmount'
  >,
  subtotal: number,
): number {
  if (promotion.discountType === EDiscountType.FIXED_AMOUNT) {
    return Math.min(promotion.discountValue, subtotal);
  }
  const discount = Math.floor((subtotal * promotion.discountValue) / 100);
  return Math.min(discount, promotion.maxDiscountAmount ?? discount, subtotal);
}
