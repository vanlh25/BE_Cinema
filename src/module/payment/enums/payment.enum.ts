export enum EPaymentStatus {
  PENDING = 'PENDING',
  PENDING_PAYMENT = 'PENDING_PAYMENT',
  SUCCESS = 'SUCCESS',
  FAILED = 'FAILED',
  REFUND_PENDING = 'REFUND_PENDING',
  REFUNDED = 'REFUNDED',
}

export enum EPaymentMethod {
  CASH = 'CASH',
  MOMO = 'MOMO',
  VNPAY = 'VNPAY',
  PAYPAL = 'PAYPAL',
  STRIPE = 'STRIPE',
  // Hai cách trả tại quầy do nhân viên tự kiểm tra trên máy của rạp
  BANK_TRANSFER = 'BANK_TRANSFER',
  CARD = 'CARD',
}

// Cách trả chỉ dùng cho đơn bán tại quầy, không đi qua cổng thanh toán
export const COUNTER_PAYMENT_METHODS: readonly EPaymentMethod[] = [
  EPaymentMethod.CASH,
  EPaymentMethod.BANK_TRANSFER,
  EPaymentMethod.CARD,
];

export enum EPaymentChannel {
  ONLINE = 'ONLINE',
  COUNTER = 'COUNTER',
}

// Lý do một khoản tiền đã nhận phải trả lại cho khách
export enum ERefundReason {
  DUPLICATE_PAYMENT = 'DUPLICATE_PAYMENT',
  LATE_PAYMENT = 'LATE_PAYMENT',
  AMOUNT_MISMATCH = 'AMOUNT_MISMATCH',
  SHOWTIME_CANCELLED = 'SHOWTIME_CANCELLED',
  SCHEDULE_CHANGED = 'SCHEDULE_CHANGED',
}

export enum ERefundStatus {
  PENDING = 'PENDING',
  REFUNDED = 'REFUNDED',
}

// Lựa chọn của khách khi suất chiếu đổi giờ
export enum EScheduleChoice {
  PENDING = 'PENDING',
  KEPT = 'KEPT',
  REFUNDED = 'REFUNDED',
}

export enum EScheduleAction {
  KEEP = 'KEEP',
  REFUND = 'REFUND',
}

// Kết quả của một giao dịch theo lời cổng thanh toán, dùng chung cho mọi cổng
export enum EGatewayState {
  PAID = 'PAID',
  // Khách đã đồng ý trả nhưng tiền chưa bị thu (chỉ có ở PayPal)
  APPROVED = 'APPROVED',
  FAILED = 'FAILED',
  PENDING = 'PENDING',
  // Không hỏi được cổng hoặc cổng trả mã lạ: chưa được phép kết luận
  UNKNOWN = 'UNKNOWN',
}
