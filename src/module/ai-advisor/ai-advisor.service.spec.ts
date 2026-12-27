import { ConfigService } from '@nestjs/config';
import { ApiError, GoogleGenAI } from '@google/genai';
import { EAgeRating, EMovieStatus } from '../movie/enums/movie.enum';
import { EDiscountType } from '../promotion/enums/promotion.enum';
import { RedisService } from '../redis/redis.service';
import {
  AdvisorCatalogService,
  IAdvisorCatalog,
} from './advisor-catalog.service';
import {
  AdvisorUserContextService,
  IAdvisorUserContext,
} from './advisor-user-context.service';
import { AiAdvisorService } from './ai-advisor.service';
import { ChatHistoryService } from './chat-history.service';
import { EChatRole } from './dto/chat.dto';

const inOneHour = new Date(Date.now() + 3_600_000).toISOString();
const oneHourAgo = new Date(Date.now() - 3_600_000).toISOString();

const catalog: IAdvisorCatalog = {
  cinemas: [
    {
      id: 1,
      name: 'Rạp A',
      city: 'TP. Hồ Chí Minh',
      address: '72 Lê Thánh Tôn, Quận 1',
      phone: '02838221001',
      email: 'rapa@cinepulse.vn',
    },
    {
      id: 2,
      name: 'Rạp B',
      city: 'Hà Nội',
      address: '272 Võ Chí Công, Tây Hồ',
      phone: '02438221005',
      email: 'rapb@cinepulse.vn',
    },
  ],
  movies: [1, 2].map((id) => ({
    id,
    title: `Phim ${id}`,
    status: EMovieStatus.NOW_SHOWING,
    genre: 'Hài',
    durationMinutes: 100,
    ageRating: EAgeRating.P,
    ageLimit: 0,
    language: 'Phụ đề Việt',
    director: null,
    cast: null,
    releaseDate: null,
    posterUrl: null,
    ratingAverage: 4.5,
    ratingCount: 12,
    summary: '',
  })),
  showtimes: [
    {
      id: 10,
      movieId: 1,
      cinemaId: 1,
      startTime: inOneHour,
      format: 'FORMAT_2D',
      cinemaName: 'Rạp A',
      price: 85000,
      maxPrice: 105000,
      seatsLeft: 42,
    },
    {
      id: 11,
      movieId: 1,
      cinemaId: 1,
      startTime: oneHourAgo,
      format: 'FORMAT_2D',
      cinemaName: 'Rạp A',
      price: 85000,
      maxPrice: 85000,
      seatsLeft: 10,
    },
    {
      id: 20,
      movieId: 2,
      cinemaId: 2,
      startTime: inOneHour,
      format: 'IMAX',
      cinemaName: 'Rạp B',
      price: 150000,
      maxPrice: 150000,
      seatsLeft: 20,
    },
  ],
  pricing: {
    basePrices: [{ roomType: 'STANDARD', dayType: 'WEEKDAY', price: 85000 }],
    surcharges: {
      vipSeat: 20000,
      coupleSeat: 30000,
      format3d: 25000,
      holiday: 15000,
    },
    discounts: { student: 20000, child: 25000 },
    timeSlots: [{ startTime: '00:00', amount: 0 }],
    upcomingHolidays: [{ date: '2027-01-01', name: 'Tết Dương lịch' }],
  },
  promotions: [
    {
      code: 'GIAM20',
      description: 'Giảm 20% vé xem phim',
      discountType: EDiscountType.PERCENTAGE,
      discountValue: 20,
      minOrderAmount: 100000,
      maxDiscountAmount: 50000,
      weekdays: null,
      cinemaIds: null,
      movieId: null,
      endDate: '2027-01-31',
    },
  ],
  concessions: [
    { name: 'Combo Bắp Nước Lớn', description: '1 bắp + 2 nước', price: 95000 },
  ],
};

const sampleUserContext: IAdvisorUserContext = {
  fullName: 'Nguyễn Minh',
  loyaltyPoints: 12000,
  tier: 'SILVER',
  earnRatePercent: 12,
  yearlySpend: 2500000,
  nextTier: { tier: 'GOLD', remainingSpend: 2500000 },
  personalPromotions: [],
  recentBookings: [
    {
      bookingCode: 'BK-9001',
      status: 'PAID',
      movieTitle: 'Phim 1',
      cinemaName: 'Rạp A',
      roomName: 'Phòng 1',
      showtimeStart: inOneHour,
      seatLabels: 'C5, C6',
      totalAmount: 170000,
      concessions: ['Combo Bắp Nước Lớn x1'],
      concessionsDelivered: false,
      ticketSummary: { total: 2, active: 2, used: 0 },
    },
  ],
};

const member = { userId: 7, ip: '127.0.0.1' };

function setup(
  response: object | Error,
  count = 1,
  hasKey = true,
  userContext: IAdvisorUserContext | null = sampleUserContext,
) {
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
  const chatHistory = {
    getRecentTurns: jest.fn().mockResolvedValue([]),
    saveTurn: jest.fn().mockResolvedValue(undefined),
  };
  const loadForUser = jest.fn().mockResolvedValue(userContext);
  const service = new AiAdvisorService(
    hasKey ? client : null,
    { getCatalog: () => Promise.resolve(catalog) } as AdvisorCatalogService,
    { loadForUser } as unknown as AdvisorUserContextService,
    redis,
    { get: () => undefined } as unknown as ConfigService,
    chatHistory as unknown as ChatHistoryService,
  );
  return { service, generate, redis, chatHistory, loadForUser };
}

const answer = (body: object) => ({
  text: JSON.stringify(body),
  candidates: [{ finishReason: 'STOP' }],
});

describe('AiAdvisorService', () => {
  it('drops made-up, foreign and past ids from suggestions and attaches price & seatsLeft', async () => {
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
    expect(result.data?.suggestions[0].showtimes).toEqual([
      expect.objectContaining({
        showtimeId: 10,
        price: 85000,
        seatsLeft: 42,
      }),
    ]);
    expect(generate).toHaveBeenCalledWith(
      expect.objectContaining({ model: 'gemini-3.5-flash-lite' }),
    );
  });

  it('includes cinemas, pricing, promotions, concessions, ratings, policies, and member context in prompt', async () => {
    const { service, generate, loadForUser } = setup(
      answer({ reply: 'Đầy đủ thông tin', suggestions: [] }),
    );

    await service.chat(member, { message: 'Đơn của tôi và giá vé thế nào?' });

    expect(loadForUser).toHaveBeenCalledWith(7);
    const payload = JSON.stringify(generate.mock.calls);
    expect(payload).toContain('72 Lê Thánh Tôn, Quận 1');
    expect(payload).toContain('GIAM20');
    expect(payload).toContain('Combo Bắp Nước Lớn');
    expect(payload).toContain('vipSeat');
    expect(payload).toContain('ratingAverage');
    expect(payload).toContain('seatsLeft');
    expect(payload).toContain('BK-9001');
    expect(payload).toContain('CHÍNH SÁCH & QUY ĐỊNH RẠP CINEPULSE');
  });

  it('never loads private member context for guest callers', async () => {
    const { service, generate, loadForUser } = setup(
      answer({ reply: 'Chào khách', suggestions: [] }),
    );

    await service.chat({ ip: '10.0.0.5' }, { message: 'Giá vé bao nhiêu?' });

    expect(loadForUser).not.toHaveBeenCalled();
    const payload = JSON.stringify(generate.mock.calls);
    expect(payload).not.toContain('BK-9001');
    expect(payload).toContain('Khách chưa đăng nhập');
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

  it('uses the saved chat of a member, not the one sent by the browser', async () => {
    const { service, generate, chatHistory } = setup(
      answer({ reply: 'Chào bạn', suggestions: [] }),
    );
    chatHistory.getRecentTurns.mockResolvedValue([
      { role: EChatRole.USER, content: 'câu đã lưu' },
    ]);

    await service.chat(member, {
      message: 'câu mới',
      history: [{ role: EChatRole.USER, content: 'câu giả mạo' }],
    });

    const sent = JSON.stringify(generate.mock.calls);
    expect(sent).toContain('câu đã lưu');
    expect(sent).not.toContain('câu giả mạo');
    expect(chatHistory.saveTurn).toHaveBeenCalledWith(
      7,
      'câu mới',
      expect.objectContaining({ reply: 'Chào bạn' }),
    );
  });

  it('never stores guest chats and still answers when saving fails', async () => {
    const guest = setup(answer({ reply: 'ok', suggestions: [] }));
    await guest.service.chat({ ip: '10.0.0.5' }, { message: 'x' });
    expect(guest.chatHistory.saveTurn).not.toHaveBeenCalled();

    const broken = setup(answer({ reply: 'ok', suggestions: [] }));
    broken.chatHistory.saveTurn.mockRejectedValue(new Error('db down'));
    await expect(
      broken.service.chat(member, { message: 'x' }),
    ).resolves.toMatchObject({ data: { reply: 'ok' } });
  });
});
