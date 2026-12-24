import { EntityManager, In } from 'typeorm';
import { BookingConcession } from '../../booking/entities/booking-concession.entity';
import { Booking } from '../../booking/entities/booking.entity';
import { SeatHold } from '../../booking/entities/seat-hold.entity';
import { ESeatHoldStatus } from '../../booking/enums/booking.enum';
import { ConcessionProduct } from '../../concession/entities/concession-product.entity';
import { Promotion } from '../../promotion/entities/promotion.entity';
import { User } from '../../users/entities/user.entity';

/**
 * Trả lại mọi tài nguyên mà một đơn đã chiếm: ghế, điểm đã dùng, lượt mã giảm giá và tồn kho bắp nước.
 * Phải gọi bên trong transaction đã khóa bản ghi booking để không hoàn hai lần.
 *
 * @param manager EntityManager của transaction hiện tại
 * @param booking Đơn đã được khóa ghi
 * @returns Danh sách seatId của đơn để nhả khóa Redis sau khi commit
 */
export async function restoreBookingResources(
  manager: EntityManager,
  booking: Booking,
): Promise<number[]> {
  const [seatHolds, bookingConcessions] = await Promise.all([
    manager.find(SeatHold, { where: { bookingId: booking.id } }),
    manager.find(BookingConcession, { where: { bookingId: booking.id } }),
  ]);

  const seatHoldIds = seatHolds
    .filter((hold) => hold.status !== ESeatHoldStatus.RELEASED)
    .map((hold) => hold.id);
  if (seatHoldIds.length > 0) {
    await manager.update(
      SeatHold,
      { id: In(seatHoldIds) },
      { status: ESeatHoldStatus.RELEASED },
    );
  }

  if (booking.userId && booking.pointsUsed > 0) {
    await manager
      .createQueryBuilder()
      .update(User)
      .set({ loyaltyPoints: () => '"loyaltyPoints" + :pointsUsed' })
      .where('id = :userId', {
        userId: booking.userId,
        pointsUsed: booking.pointsUsed,
      })
      .execute();
  }

  if (booking.promotionId) {
    await manager
      .createQueryBuilder()
      .update(Promotion)
      .set({ usedCount: () => 'GREATEST("usedCount" - 1, 0)' })
      .where('id = :promotionId', { promotionId: booking.promotionId })
      .execute();
  }

  // Hoàn tồn kho bắp nước theo productId tăng dần chống deadlock
  const sortedConcessions = [...bookingConcessions].sort(
    (a, b) => a.productId - b.productId,
  );
  for (const item of sortedConcessions) {
    await manager
      .createQueryBuilder()
      .update(ConcessionProduct)
      .set({ stockQuantity: () => '"stockQuantity" + :qty' })
      .where('id = :id', { id: item.productId, qty: item.quantity })
      .execute();
  }

  return seatHolds.map((hold) => hold.seatId);
}
