import { EntityManager } from 'typeorm';
import { Booking } from '../../booking/entities/booking.entity';
import { EBookingStatus } from '../../booking/enums/booking.enum';
import { EMemberTier } from '../enums/loyalty.enum';

export interface ITierRule {
  tier: EMemberTier;
  // Tổng tiền tối thiểu trong 12 tháng gần nhất
  minSpend: number;
  // Phần tiền vé được đổi thành điểm
  earnRate: number;
}

// Xếp từ thấp đến cao, resolveTier dựa vào thứ tự này
export const TIER_RULES: readonly ITierRule[] = [
  { tier: EMemberTier.MEMBER, minSpend: 0, earnRate: 0.1 },
  { tier: EMemberTier.SILVER, minSpend: 2_000_000, earnRate: 0.12 },
  { tier: EMemberTier.GOLD, minSpend: 5_000_000, earnRate: 0.15 },
];

/** Hạng ứng với số tiền đã trả trong 12 tháng gần nhất. */
export function resolveTier(spend: number): ITierRule {
  return (
    TIER_RULES.findLast((rule) => spend >= rule.minSpend) ?? TIER_RULES[0]
  );
}

/** Hạng kế tiếp, null khi đã ở hạng cao nhất. */
export function findNextTier(spend: number): ITierRule | null {
  return TIER_RULES.find((rule) => rule.minSpend > spend) ?? null;
}

/** Số điểm của một đơn; làm tròn trước khi cắt để 0.15 * 100000 không hụt vì số thực. */
export function calculateEarnedPoints(
  totalAmount: number,
  earnRate: number,
): number {
  return Math.floor(Math.round(totalAmount * earnRate * 100) / 100);
}

/**
 * Tổng tiền các đơn đã trả trong 12 tháng gần nhất.
 * Đơn được hoàn tiền không còn PAID nên tự rời khỏi tổng; vé mua lúc chưa có tài khoản không tính.
 */
export async function loadMemberSpend(
  manager: EntityManager,
  userId: number,
): Promise<number> {
  const row = await manager
    .createQueryBuilder(Booking, 'booking')
    .leftJoin('booking.payment', 'payment')
    .select('COALESCE(SUM(booking.totalAmount), 0)', 'spend')
    .where('booking.userId = :userId', { userId })
    .andWhere('booking.status = :paid', { paid: EBookingStatus.PAID })
    .andWhere('booking.guestEmail IS NULL')
    .andWhere(
      `COALESCE(payment.paymentDate, booking.createdAt) > now() - interval '12 months'`,
    )
    .getRawOne<{ spend: string }>();
  return Number(row?.spend) || 0;
}
