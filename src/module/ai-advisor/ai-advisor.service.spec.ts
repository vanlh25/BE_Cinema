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
    { id: 10, movieId: 1, startTime: inOneHour, format: 'FORMAT_2D', cinemaName: 'Rạp A' },
    { id: 11, movieId: 1, startTime: oneHourAgo, format: 'FORMAT_2D', cinemaName: 'Rạp A' },
    { id: 20, movieId: 2, startTime: inOneHour, format: 'IMAX', cinemaName: 'Rạp B' },
  ],
};

function setup(response: object | Error, count = 1, hasKey = true) {
  const generate = jest.fn(() =>
    response instanceof Error
      ? Promise.reject(response)
      : Promise.resolve(response),
  );
  const client = {
    models: { generateContent: generate },
  } as unknown as GoogleGenAI;
  const service = new AiAdvisorService(
    hasKey ? client : null,
    { getCatalog: () => Promise.resolve(catalog) } as AdvisorCatalogService,
    { incrementWithTtl: () => Promise.resolve(count) } as unknown as RedisService,
    { get: () => undefined } as unknown as ConfigService,
  );
  return { service, generate };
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

    const result = await service.chat(7, { message: 'Có phim hài không?' });

    expect(result.data?.suggestions).toHaveLength(1);
    expect(result.data?.suggestions[0].showtimes.map((s) => s.showtimeId)).toEqual([10]);
    expect(generate).toHaveBeenCalledWith(
      expect.objectContaining({ model: 'gemini-3.5-flash-lite' }),
    );
  });

  it('answers politely when the question is blocked', async () => {
    const { service } = setup({ promptFeedback: { blockReason: 'SAFETY' } });

    const result = await service.chat(7, { message: 'x' });

    expect(result.data?.suggestions).toEqual([]);
  });

  it.each([
    ['provider error', new Error('boom')],
    ['cut off output', { text: '{"re', candidates: [{ finishReason: 'MAX_TOKENS' }] }],
  ])('returns 503 on %s', async (_name, response) => {
    const { service } = setup(response);

    await expect(service.chat(7, { message: 'x' })).rejects.toMatchObject({ status: 503 });
  });

  it('returns 429 when the Gemini quota runs out', async () => {
    const { service } = setup(new ApiError({ status: 429, message: 'quota' }));

    await expect(service.chat(7, { message: 'x' })).rejects.toMatchObject({ status: 429 });
  });

  it('does not call the model without a key or over quota', async () => {
    const noKey = setup(answer({}), 1, false);
    const overQuota = setup(answer({}), 6);

    await expect(noKey.service.chat(7, { message: 'x' })).rejects.toMatchObject({ status: 503 });
    await expect(overQuota.service.chat(7, { message: 'x' })).rejects.toMatchObject({ status: 429 });
    expect(overQuota.generate).not.toHaveBeenCalled();
  });
});
