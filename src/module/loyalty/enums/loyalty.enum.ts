export enum EMemberTier {
  MEMBER = 'MEMBER',
  SILVER = 'SILVER',
  GOLD = 'GOLD',
}

export enum EPointChange {
  // Số dư có trước khi hệ thống bắt đầu ghi lịch sử
  OPENING = 'OPENING',
  EARNED = 'EARNED',
  USED = 'USED',
  // Trả lại điểm đã dùng khi đơn hủy, hết hạn hoặc khách bớt điểm
  RETURNED = 'RETURNED',
  // Thu lại điểm thưởng khi đơn được hoàn tiền
  REVOKED = 'REVOKED',
}
