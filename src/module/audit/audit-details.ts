const HIDDEN_FIELD = /password|otp|token|secret|guest|credential/i;
const MAX_FIELDS = 30;
const MAX_TEXT_LENGTH = 200;
const MAX_LIST_ITEMS = 20;

const isScalar = (value: unknown): value is string | number | boolean | null =>
  value === null || ['string', 'number', 'boolean'].includes(typeof value);

/**
 * Rút gọn dữ liệu gửi lên để lưu nhật ký: bỏ mật khẩu, mã xác thực, thông tin khách
 * và mọi cấu trúc lồng nhau; cắt ngắn chữ dài.
 */
export function pickAuditDetails(body: unknown): Record<string, unknown> {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    return {};
  }
  const details: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(body).slice(0, MAX_FIELDS)) {
    if (HIDDEN_FIELD.test(key)) {
      continue;
    }
    if (typeof value === 'string') {
      details[key] = value.slice(0, MAX_TEXT_LENGTH);
    } else if (isScalar(value)) {
      details[key] = value;
    } else if (Array.isArray(value)) {
      const items: unknown[] = value;
      // Danh sách dài hoặc phức tạp chỉ ghi số lượng
      details[key] =
        items.length <= MAX_LIST_ITEMS && items.every(isScalar)
          ? items
          : `${items.length} mục`;
    }
  }
  return details;
}
