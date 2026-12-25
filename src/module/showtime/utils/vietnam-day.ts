const VIETNAM_OFFSET = '+07:00';
const dayFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Ho_Chi_Minh',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/** Ngày hôm nay ở Việt Nam dạng YYYY-MM-DD. */
export function vietnamToday(): string {
  return dayFormatter.format(new Date());
}

/** Phần ngày của một cột kiểu date, dù driver trả chuỗi hay Date. */
export function toDateOnly(value: Date | string): string {
  return typeof value === 'string'
    ? value.slice(0, 10)
    : value.toISOString().slice(0, 10);
}

/** 00:00 của ngày đó theo giờ Việt Nam. */
export function startOfVietnamDay(value: Date | string): Date {
  return new Date(`${toDateOnly(value)}T00:00:00.000${VIETNAM_OFFSET}`);
}
