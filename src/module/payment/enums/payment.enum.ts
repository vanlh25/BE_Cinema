export enum EPaymentStatus {
  PENDING = 'PENDING',
  PENDING_PAYMENT = 'PENDING_PAYMENT',
  SUCCESS = 'SUCCESS',
  FAILED = 'FAILED',
  REFUND_PENDING = 'REFUND_PENDING',
}

export enum EPaymentMethod {
  CASH = 'CASH',
  MOMO = 'MOMO',
  VNPAY = 'VNPAY',
  PAYPAL = 'PAYPAL',
}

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
}

// Kết quả của một giao dịch theo lời cổng thanh toán, dùng chung cho cả ba cổng
export enum EGatewayState {
  PAID = 'PAID',
  // Khách đã đồng ý trả nhưng tiền chưa bị thu (chỉ có ở PayPal)
  APPROVED = 'APPROVED',
  FAILED = 'FAILED',
  PENDING = 'PENDING',
  // Không hỏi được cổng hoặc cổng trả mã lạ: chưa được phép kết luận
  UNKNOWN = 'UNKNOWN',
}
