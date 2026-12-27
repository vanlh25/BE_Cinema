import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { Repository } from 'typeorm';
import { Movie } from '../movie/entities/movie.entity';
import { BannerService } from './banner.service';
import { SaveBannerDto } from './dto/content.dto';
import { Banner } from './entities/banner.entity';
import { toSlug } from './utils/slug';

describe('content', () => {
  const linkErrors = (linkUrl: string) =>
    validateSync(
      plainToInstance(SaveBannerDto, {
        movieId: 1,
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

  it('requires a valid movieId and allows empty title/imageUrl', () => {
    const valid = validateSync(
      plainToInstance(SaveBannerDto, {
        movieId: 5,
        title: '',
        imageUrl: '',
        linkUrl: '',
        sortOrder: 0,
        isActive: true,
      }),
    );
    expect(valid).toHaveLength(0);

    const missingMovie = validateSync(
      plainToInstance(SaveBannerDto, {
        sortOrder: 0,
        isActive: true,
      }),
    );
    expect(missingMovie.some((e) => e.property === 'movieId')).toBe(true);
  });

  it('creates a movie banner defaulting title to the movie title and rejects unknown movies', async () => {
    const movie = { id: 7, title: 'Dune 3', posterUrl: 'https://img/dune.jpg' };
    const bannerRepo = {
      create: jest.fn((data: unknown) => data),
      save: jest.fn((data: Record<string, unknown>) =>
        Promise.resolve({ id: 10, ...data }),
      ),
      findOne: jest.fn(() =>
        Promise.resolve({ id: 10, movieId: 7, title: 'Dune 3', movie }),
      ),
    };
    const movieRepo = {
      findOne: jest.fn(({ where }: { where: { id: number } }) =>
        Promise.resolve(where.id === 7 ? movie : null),
      ),
    };
    const service = new BannerService(
      bannerRepo as unknown as Repository<Banner>,
      movieRepo as unknown as Repository<Movie>,
    );

    const created = await service.createBanner({
      movieId: 7,
      title: null,
      imageUrl: null,
      linkUrl: null,
      sortOrder: 1,
      isActive: true,
    });
    expect(created.data).toMatchObject({
      movieId: 7,
      title: 'Dune 3',
      movie,
    });
    expect(bannerRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({
        movieId: 7,
        title: 'Dune 3',
        imageUrl: null,
      }),
    );

    await expect(
      service.createBanner({
        movieId: 999,
        sortOrder: 0,
        isActive: true,
      }),
    ).rejects.toMatchObject({
      response: { error: { code: 'MOVIE_NOT_FOUND' } },
    });
  });

  it('turns Vietnamese titles into web addresses', () => {
    expect(toSlug('Đêm phim Tết: giảm 50%!')).toBe('dem-phim-tet-giam-50');
    expect(toSlug('???')).toBe('tin-tuc');
  });
});
