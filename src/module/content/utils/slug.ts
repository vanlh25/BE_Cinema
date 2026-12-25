const MAX_SLUG_LENGTH = 200;

/** Đổi tiêu đề tiếng Việt thành phần địa chỉ, ví dụ "Đêm phim Tết" thành "dem-phim-tet". */
export function toSlug(title: string): string {
  const slug = title
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, MAX_SLUG_LENGTH)
    .replace(/^-+|-+$/g, '');
  return slug || 'tin-tuc';
}
