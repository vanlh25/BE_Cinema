import { EntityManager } from 'typeorm';
import { Refund } from '../entities/refund.entity';

type RefundInput = Pick<
  Refund,
  | 'bookingId'
  | 'paymentTransactionId'
  | 'method'
  | 'amount'
  | 'reason'
  | 'paymentCode'
>;

/**
 * Mở một khoản chờ hoàn tiền. Phải gọi trong transaction đang khóa đơn
 * để khoản hoàn và trạng thái đơn luôn đi cùng nhau.
 */
export async function openRefund(
  manager: EntityManager,
  input: RefundInput,
): Promise<void> {
  // Đơn 0 đồng không có tiền để trả lại
  if (input.amount <= 0) {
    return;
  }
  await manager.save(Refund, manager.create(Refund, input));
}
