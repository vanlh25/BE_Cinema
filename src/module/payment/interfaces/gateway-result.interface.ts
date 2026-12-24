import { EGatewayState } from '../enums/payment.enum';

/** Kết quả giao dịch đã chuẩn hóa, không phụ thuộc cổng nào trả về. */
export interface IGatewayResult {
  state: EGatewayState;
  // Số tiền VND cổng báo đã thu; null khi chưa thu hoặc không xác định được
  amount: number | null;
  transactionCode: string | null;
}

/** Kết quả khi chưa có khoản tiền nào được thu. */
export function unpaidResult(
  state: Exclude<EGatewayState, EGatewayState.PAID>,
): IGatewayResult {
  return { state, amount: null, transactionCode: null };
}
