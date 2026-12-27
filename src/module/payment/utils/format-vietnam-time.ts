const formatter = new Intl.DateTimeFormat('vi-VN', {
  timeZone: 'Asia/Ho_Chi_Minh',
  hour: '2-digit',
  minute: '2-digit',
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour12: false,
});

/** Giờ Việt Nam dùng trong email và thông báo, ví dụ 19:30 24/12/2026. */
export function formatVietnamTime(value: Date): string {
  return formatter.format(value);
}
