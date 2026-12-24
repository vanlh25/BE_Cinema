import { ConfigService } from '@nestjs/config';
import { ApiError, GoogleGenAI } from '@google/genai';
import { EMovieStatus } from '../movie/enums/movie.enum';
import { RedisService } from '../redis/redis.service';
import {
  AdvisorCatalogService,
  IAdvisorCatalog,
} from './advisor-catalog.service';
import { AiAdvisorService } from './ai-advisor.service';

const inOneHour = new Date(Date.now() + 3_600_000).toISOString();
const oneHourAgo = new Date(Date.now() - 3_600_000).toISOString();

const catalog: IAdvisorCatalog = {
  movies: [1, 2].map((id) => ({
    id,
    title: `Phim ${id}`,
    status: EMovieStatus.NOW_SHOWING,
    genre: 'Hài',
    durationMinutes: 100,
    ageLimit: null,
    language: null,
    director: null,
    cast: null,
    releaseDate: null,
    posterUrl: null,
    summary: '',
  })),
  showtimes: [
    {
      id: 10,
      movieId: 1,
      startTime: inOneHour,
      format: 'FORMAT_2D',
      cinemaName: 'Rạp A',
    },
    {
      id: 11,
      movieId: 1,
      startTime: oneHourAgo,
      format: 'FORMAT_2D',
      cinemaName: 'Rạp A',
    },
    {
      id: 20,
      movieId: 2,
      startTime: inOneHour,
      format: 'IMAX',
      cinemaName: 'Rạp B',
    },
  ],
};

const member = { userId: 7, ip: '127.0.0.1' };

function setup(response: object | Error, count = 1, hasKey = true) {
  const generate = jest.fn(() =>
    response instanceof Error
      ? Promise.reject(response)
      : Promise.resolve(response),
  );
  const client = {
    models: { generateContent: generate },
  } as unknown as GoogleGenAI;
  const redis = {
    incrementWithTtl: () => Promise.resolve(count),
  } as unknown as RedisService;
  const service = new AiAdvisorService(
    hasKey ? client : null,
    { getCatalog: () => Promise.resolve(catalog) } as AdvisorCatalogService,
    redis,
    { get: () => undefined } as unknown as ConfigService,
  );
  return { service, generate, redis };
}

const answer = (body: object) => ({
  text: JSON.stringify(body),
  candidates: [{ finishReason: 'STOP' }],
});

describe('AiAdvisorService', () => {
  it('drops made-up, foreign and past ids from suggestions', async () => {
    const { service, generate } = setup(
      answer({
        reply: 'Gợi ý cho bạn',
        suggestions: [
          { movieId: 1, showtimeIds: [10, 11, 20, 999], reason: 'Vui' },
          { movieId: 99, showtimeIds: [10], reason: 'Không có thật' },
          { movieId: 1, showtimeIds: [10], reason: 'Trùng' },
        ],
      }),
    );

    const result = await service.chat(member, {
      message: 'Có phim hài không?',
    });

    expect(result.data?.suggestions).toHaveLength(1);
    expect(
      result.data?.suggestions[0].showtimes.map((s) => s.showtimeId),
    ).toEqual([10]);
    expect(generate).toHaveBeenCalledWith(
      expect.objectContaining({ model: 'gemini-3.5-flash-lite' }),
    );
  });

  it('answers politely when the question is blocked', async () => {
    const { service } = setup({ promptFeedback: { blockReason: 'SAFETY' } });

    const result = await service.chat(member, { message: 'x' });

    expect(result.data?.suggestions).toEqual([]);
  });

  it.each([
    ['provider error', new Error('boom')],
    [
      'cut off output',
      { text: '{"re', candidates: [{ finishReason: 'MAX_TOKENS' }] },
    ],
  ])('returns 503 on %s', async (_name, response) => {
    const { service } = setup(response);

    await expect(service.chat(member, { message: 'x' })).rejects.toMatchObject({
      status: 503,
    });
  });

  it('gives guests a smaller daily limit keyed by IP', async () => {
    // 21 lượt: quá hạn ngày của khách nhưng chưa quá hạn của tài khoản
    const guest = setup(answer({}), 1);
    const increment = jest.fn((key: string) =>
      Promise.resolve(key.includes(':day:') ? 21 : 1),
    );
    Object.assign(guest.redis, { incrementWithTtl: increment });

    await expect(
      guest.service.chat({ ip: '10.0.0.5' }, { message: 'x' }),
    ).rejects.toMatchObject({ status: 429 });
    expect(increment).toHaveBeenCalledWith(
      'ai-advisor:day:guest:10.0.0.5',
      expect.any(Number),
    );
    expect(guest.generate).not.toHaveBeenCalled();
  });

  it('returns 429 when the Gemini quota runs out', async () => {
    const { service } = setup(new ApiError({ status: 429, message: 'quota' }));

    await expect(service.chat(member, { message: 'x' })).rejects.toMatchObject({
      status: 429,
    });
  });

  it('does not call the model without a key or over quota', async () => {
    const noKey = setup(answer({}), 1, false);
    const overQuota = setup(answer({}), 6);

    await expect(
      noKey.service.chat(member, { message: 'x' }),
    ).rejects.toMatchObject({ status: 503 });
    await expect(
      overQuota.service.chat(member, { message: 'x' }),
    ).rejects.toMatchObject({ status: 429 });
    expect(overQuota.generate).not.toHaveBeenCalled();
  });
});
