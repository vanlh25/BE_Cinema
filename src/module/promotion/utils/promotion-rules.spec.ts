import { EDiscountType } from '../enums/promotion.enum';
import {
  assertPromotionFitsShowtime,
  assertPromotionMinOrder,
  calculatePromotionDiscount,
} from './promotion-rules';

describe('promotion rules', () => {
  const percent = (
    discountValue: number,
    maxDiscountAmount: number | null,
  ) => ({
    discountType: EDiscountType.PERCENTAGE,
    discountValue,
    maxDiscountAmount,
  });

  it('caps a percentage voucher', () => {
    expect(calculatePromotionDiscount(percent(20, 50000), 400000)).toBe(50000);
    expect(calculatePromotionDiscount(percent(20, 50000), 200000)).toBe(40000);
    expect(calculatePromotionDiscount(percent(20, null), 400000)).toBe(80000);
  });

  it('never discounts more than the order', () => {
    expect(
      calculatePromotionDiscount(
        {
          discountType: EDiscountType.FIXED_AMOUNT,
          discountValue: 500000,
          maxDiscountAmount: null,
        },
        85000,
      ),
    ).toBe(85000);
  });

  it('accepts an order exactly at the minimum', () => {
    const check = (subtotal: number) => () =>
      assertPromotionMinOrder({ minOrderAmount: 150000 }, subtotal);
    expect(check(150000)).not.toThrow();
    expect(check(149999)).toThrow();
  });

  it('uses the weekday of the showtime in Vietnam', () => {
    const check = (startTime: string) => () =>
      assertPromotionFitsShowtime(
        { weekdays: [6, 7], cinemaIds: null },
        { startTime: new Date(startTime), cinemaId: 1 },
      );
    // 18:00 UTC thứ Sáu là 01:00 thứ Bảy ở Việt Nam, 18:00 UTC Chủ nhật đã là thứ Hai
    expect(check('2027-01-08T18:00:00Z')).not.toThrow();
    expect(check('2027-01-10T18:00:00Z')).toThrow();
  });

  it('checks the cinema and treats an empty list as everywhere', () => {
    const check = (cinemaIds: number[] | null) => () =>
      assertPromotionFitsShowtime(
        { weekdays: null, cinemaIds },
        { startTime: new Date(), cinemaId: 3 },
      );
    expect(check([1, 3])).not.toThrow();
    expect(check([])).not.toThrow();
    expect(check([1, 2])).toThrow();
  });
});
