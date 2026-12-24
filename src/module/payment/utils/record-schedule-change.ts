import { EntityManager, In } from 'typeorm';
import { Booking } from '../../booking/entities/booking.entity';
import { EBookingStatus } from '../../booking/enums/booking.enum';
import { ScheduleChange } from '../entities/schedule-change.entity';
import { EScheduleChoice } from '../enums/payment.enum';

// QUY TẮC NGHIỆP VỤ: khách phải chọn giữ vé hay hoàn tiền trước giờ chiếu 2 tiếng
const CHOICE_LEAD_MS = 2 * 60 * 60 * 1000;

/** Hạn chọn tính theo giờ sớm hơn giữa cũ và mới; đổi quá sát thì cho chọn đến lúc suất mới bắt đầu. */
export function resolveChoiceDeadline(
  oldStart: Date,
  newStart: Date,
  now: Date = new Date(),
): Date {
  const deadline = new Date(
    Math.min(oldStart.getTime(), newStart.getTime()) - CHOICE_LEAD_MS,
  );
  return deadline > now ? deadline : newStart;
}

/**
 * Cho mọi đơn của suất chiếu được chọn lại sau khi đổi giờ.
 * Gồm cả đơn chưa trả tiền, vì khách có thể đang ở trang thanh toán với giờ cũ.
 */
export async function recordScheduleChange(
  manager: EntityManager,
  showtimeId: number,
  oldStartTime: Date,
  newStartTime: Date,
): Promise<void> {
  const bookings = await manager.find(Booking, {
    where: {
      showtimeId,
      status: In([EBookingStatus.PAID, EBookingStatus.PENDING]),
    },
    select: ['id'],
  });
  if (bookings.length === 0) {
    return;
  }
  const deadline = resolveChoiceDeadline(oldStartTime, newStartTime);
  await manager.upsert(
    ScheduleChange,
    bookings.map(({ id }) => ({
      bookingId: id,
      oldStartTime,
      newStartTime,
      deadline,
      choice: EScheduleChoice.PENDING,
      decidedAt: null,
    })),
    ['bookingId'],
  );
}
