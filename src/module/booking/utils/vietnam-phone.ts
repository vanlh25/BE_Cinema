/** Đưa số điện thoại về một cách viết: bỏ khoảng trắng, dấu chấm, gạch và đổi +84 thành 0. */
export function normalizeVietnamPhone(value: string): string {
  return value.replace(/[\s.-]/g, '').replace(/^(\+84|84)(?=\d{9}$)/, '0');
}
