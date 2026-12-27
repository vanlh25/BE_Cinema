import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateMovieRequestDto, GetMoviesQueryDto } from './dto/movie.dto';

const failedFields = async (dto: object): Promise<string[]> =>
  (await validate(dto)).map((error) => error.property);

describe('Movie DTO', () => {
  const movie = { name: 'Phim thử', duration: 100, status: 'NOW_SHOWING' };

  it('nhận nhiều thể loại từ form gửi kèm ảnh, vốn chỉ có chuỗi', async () => {
    const dto = plainToInstance(CreateMovieRequestDto, {
      ...movie,
      genres: 'Hành động, Phiêu lưu',
      ageRating: 'K',
    });
    expect(dto.genres).toEqual(['Hành động', 'Phiêu lưu']);
    expect(await failedFields(dto)).toEqual([]);
  });

  it.each([
    ['thiếu thể loại', {}],
    ['thể loại ngoài danh mục', { genres: ['Hanh dong'] }],
    ['thể loại bị trùng', { genres: ['Hài', 'Hài'] }],
  ])('từ chối khi %s', async (_label, extra) => {
    const dto = plainToInstance(CreateMovieRequestDto, { ...movie, ...extra });
    expect(await failedFields(dto)).toContain('genres');
  });

  it('từ chối nhãn tuổi không có trong quy định', async () => {
    const dto = plainToInstance(CreateMovieRequestDto, {
      ...movie,
      genres: ['Hài'],
      ageRating: 'T15',
    });
    expect(await failedFields(dto)).toEqual(['ageRating']);
  });

  it('chỉ nhận hai chiều sắp xếp', async () => {
    const dto = plainToInstance(GetMoviesQueryDto, { sortOrder: 'RANDOM' });
    expect(await failedFields(dto)).toEqual(['sortOrder']);
  });
});
