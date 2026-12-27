export enum EPaymentStatus {
  PENDING = 'PENDING',
  PENDING_PAYMENT = 'PENDING_PAYMENT',
  SUCCESS = 'SUCCESS',
  FAILED = 'FAILED',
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
