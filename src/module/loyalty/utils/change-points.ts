import { EntityManager } from 'typeorm';
import { User } from '../../users/entities/user.entity';
import { PointTransaction } from '../entities/point-transaction.entity';
import { EPointChange } from '../enums/loyalty.enum';

export interface IPointChange {
  userId: number;
  bookingId: number | null;
  type: EPointChange;
  // Dương là cộng, âm là trừ
  amount: number;
}

/**
 * Nơi duy nhất đổi số điểm của khách, để số dư và lịch sử luôn khớp nhau.
 * Phải gọi trong transaction; dòng user được khóa tới khi transaction kết thúc.
 *
 * @param manager EntityManager của transaction hiện tại
 * @returns false khi trừ điểm để dùng mà số dư không đủ, lúc đó chưa thay đổi gì
 */
export async function changePoints(
  manager: EntityManager,
  { userId, bookingId, type, amount }: IPointChange,
): Promise<boolean> {
  if (amount === 0) {
    return true;
  }
  const user = await manager.findOne(User, {
    where: { id: userId },
    select: ['id', 'loyaltyPoints'],
    lock: { mode: 'pessimistic_write' },
  });
  if (!user) {
    return false;
  }

  const isRevoking = type === EPointChange.REVOKED;
  if (!isRevoking && user.loyaltyPoints + amount < 0) {
    return false;
  }
  // Khách có thể đã dùng hết điểm thưởng trước khi rạp hoàn tiền: thu được bao nhiêu ghi bấy nhiêu
  const balanceAfter = Math.max(user.loyaltyPoints + amount, 0);
  const appliedAmount = balanceAfter - user.loyaltyPoints;
  if (appliedAmount === 0) {
    return true;
  }

  await manager.update(User, { id: userId }, { loyaltyPoints: balanceAfter });
  await manager.insert(PointTransaction, {
    userId,
    bookingId,
    type,
    amount: appliedAmount,
    balanceAfter,
  });
  return true;
}
