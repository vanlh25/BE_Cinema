import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { SaveBannerDto } from './dto/content.dto';
import { toSlug } from './utils/slug';

describe('content', () => {
  const linkErrors = (linkUrl: string) =>
    validateSync(
      plainToInstance(SaveBannerDto, {
        title: 'Banner',
        imageUrl: 'https://res.cloudinary.com/a.jpg',
        linkUrl,
        sortOrder: 0,
        isActive: true,
      }),
    ).length;

  it.each(['/movies/1', 'https://example.com/a', ''])(
    'accepts the banner link "%s"',
    (link) => expect(linkErrors(link)).toBe(0),
  );

  it.each([
    'javascript:alert(1)',
    '//evil.com',
    '/\\evil.com',
    'http://example.com',
  ])('rejects the banner link "%s"', (link) =>
    expect(linkErrors(link)).toBe(1),
  );

  it('turns Vietnamese titles into web addresses', () => {
    expect(toSlug('Đêm phim Tết: giảm 50%!')).toBe('dem-phim-tet-giam-50');
    expect(toSlug('???')).toBe('tin-tuc');
  });
});
