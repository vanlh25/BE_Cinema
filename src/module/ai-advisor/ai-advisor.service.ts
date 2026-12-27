import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  ApiError,
  GenerateContentResponse,
  GoogleGenAI,
  ThinkingLevel,
  FinishReason,
} from '@google/genai';
import { z } from 'zod';
import { ENV_VARS } from '../../constants/env.constants';
import { ApiResponse } from '../../core/dto/ApiResponse.dto';
import { CustomException } from '../../core/exceptions/custom.exception';
import { RedisService } from '../redis/redis.service';
import {
  AdvisorCatalogService,
  IAdvisorCatalog,
} from './advisor-catalog.service';
import {
  AdvisorUserContextService,
  IAdvisorUserContext,
} from './advisor-user-context.service';
import {
  advisorAnswerSchema,
  buildSystemPrompt,
  buildUserContextNote,
  describeNow,
  IAdvisorAnswer,
} from './advisor-prompt';
import {
  AI_MAX_OUTPUT_TOKENS,
  GEMINI_CLIENT,
  GUEST_REQUESTS_PER_DAY,
  DAY_SECONDS,
  DEFAULT_AI_MODEL,
  MAX_HISTORY_ITEMS,
  MAX_SHOWTIMES_PER_SUGGESTION,
  MAX_SUGGESTIONS,
  MINUTE_SECONDS,
  USER_REQUESTS_PER_DAY,
  USER_REQUESTS_PER_MINUTE,
} from './ai-advisor.constants';
import {
  IAdvisorCaller,
  IAdvisorReply,
  ISuggestedMovie,
} from './ai-advisor.types';
import { ChatHistoryService } from './chat-history.service';
import { ChatHistoryItemDto, ChatRequestDto, EChatRole } from './dto/chat.dto';

@Injectable()
export class AiAdvisorService {
  private readonly logger = new Logger(AiAdvisorService.name);

  constructor(
    @Inject(GEMINI_CLIENT) private readonly gemini: GoogleGenAI | null,
    private readonly catalogService: AdvisorCatalogService,
    private readonly userContextService: AdvisorUserContextService,
    private readonly redisService: RedisService,
    private readonly config: ConfigService,
    private readonly chatHistory: ChatHistoryService,
  ) {}

  /**
   * Trả lời một câu hỏi tư vấn phim dựa trên dữ liệu thật của rạp.
   *
   * @param caller Người hỏi (tài khoản hoặc IP của khách), dùng để giới hạn số lượt
   * @param dto Câu hỏi và lịch sử hội thoại gần nhất
   * @returns Câu trả lời kèm thẻ phim đã đối chiếu lại với cơ sở dữ liệu
   * @throws CustomException (429) Khi người hỏi hết lượt hoặc hết hạn mức Gemini
   * @throws CustomException (503) Khi chưa cấu hình hoặc dịch vụ AI gặp lỗi
   */
  async chat(
    caller: IAdvisorCaller,
    dto: ChatRequestDto,
  ): Promise<ApiResponse<IAdvisorReply>> {
    // Bước 1: Chưa có key thì báo sớm, không trừ lượt của khách
    if (!this.gemini) {
      throw this.unavailable();
    }

    // Bước 2: Giới hạn theo người hỏi để một người không dùng hết hạn mức chi phí
    await this.assertQuota(caller);

    // Bước 3: Nạp dữ liệu thật của rạp + ngữ cảnh cá nhân (nếu đã đăng nhập) song song
    const [catalog, history, userContext] = await Promise.all([
      this.catalogService.getCatalog(),
      // Đã đăng nhập thì dùng hội thoại lưu ở máy chủ, không tin phần trình duyệt gửi lên
      caller.userId === undefined
        ? Promise.resolve(dto.history ?? [])
        : this.chatHistory.getRecentTurns(caller.userId, MAX_HISTORY_ITEMS),
      caller.userId === undefined
        ? Promise.resolve(null)
        : this.userContextService.loadForUser(caller.userId),
    ]);
    const answer = await this.askModel(
      this.gemini,
      catalog,
      userContext,
      dto.message,
      history,
    );

    // Bước 4: Đối chiếu lại mọi ID, thông tin trên thẻ lấy từ cơ sở dữ liệu
    const result: IAdvisorReply = {
      reply: answer.reply.trim(),
      suggestions: this.resolveSuggestions(catalog, answer),
    };

    // Bước 5: Lưu lượt hỏi đáp; lưu lỗi thì khách vẫn nhận được câu trả lời
    if (caller.userId !== undefined) {
      try {
        await this.chatHistory.saveTurn(caller.userId, dto.message, result);
      } catch (error) {
        this.logger.error(
          `Không lưu được lượt chat của user #${caller.userId}`,
          error instanceof Error ? error.stack : undefined,
        );
      }
    }
    return new ApiResponse(true, 'Trợ lý đã trả lời', result);
  }

  private async assertQuota({ userId, ip }: IAdvisorCaller): Promise<void> {
    const isGuest = userId === undefined;
    const owner = isGuest ? `guest:${ip}` : `${userId}`;
    const dailyLimit = isGuest ? GUEST_REQUESTS_PER_DAY : USER_REQUESTS_PER_DAY;

    const perMinute = await this.redisService.incrementWithTtl(
      `ai-advisor:minute:${owner}`,
      MINUTE_SECONDS,
    );
    if (perMinute > USER_REQUESTS_PER_MINUTE) {
      throw new CustomException(
        HttpStatus.TOO_MANY_REQUESTS,
        'AI_RATE_LIMITED',
        'Bạn hỏi hơi nhanh, vui lòng đợi một phút rồi thử lại.',
      );
    }

    const perDay = await this.redisService.incrementWithTtl(
      `ai-advisor:day:${owner}`,
      DAY_SECONDS,
    );
    if (perDay > dailyLimit) {
      throw new CustomException(
        HttpStatus.TOO_MANY_REQUESTS,
        'AI_DAILY_LIMIT',
        isGuest
          ? 'Bạn đã dùng hết lượt hỏi hôm nay. Đăng nhập để được hỏi thêm nhé.'
          : 'Bạn đã dùng hết lượt hỏi hôm nay, hẹn bạn vào ngày mai.',
      );
    }
  }

  private async askModel(
    client: GoogleGenAI,
    catalog: IAdvisorCatalog,
    userContext: IAdvisorUserContext | null,
    message: string,
    history: ChatHistoryItemDto[],
  ): Promise<IAdvisorAnswer> {
    const model =
      this.config.get<string>(ENV_VARS.AI_MODEL)?.trim() || DEFAULT_AI_MODEL;
    // Hội thoại gửi lên model phải bắt đầu bằng lượt của khách
    const firstUserIndex = history.findIndex(
      (item) => item.role === EChatRole.USER,
    );
    const pastTurns = firstUserIndex < 0 ? [] : history.slice(firstUserIndex);

    let response: GenerateContentResponse;
    try {
      response = await client.models.generateContent({
        model,
        contents: [
          ...pastTurns.map((item) => ({
            // Gemini gọi lượt của trợ lý là "model"
            role: item.role === EChatRole.USER ? 'user' : 'model',
            parts: [{ text: item.content }],
          })),
          {
            role: 'user',
            parts: [
              {
                text: `(${describeNow(new Date())})\n${buildUserContextNote(userContext)}\n\nCâu hỏi của khách:\n${message}`,
              },
            ],
          },
        ],
        config: {
          systemInstruction: buildSystemPrompt(catalog),
          responseMimeType: 'application/json',
          responseJsonSchema: z.toJSONSchema(advisorAnswerSchema),
          maxOutputTokens: AI_MAX_OUTPUT_TOKENS,
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        },
      });
    } catch (error) {
      // Chỉ ghi mã lỗi ở log, không trả chi tiết nhà cung cấp ra client
      this.logger.error(
        error instanceof ApiError
          ? `Gemini API lỗi ${error.status}: ${error.message}`
          : `Không gọi được Gemini API: ${String(error)}`,
      );
      // Gói miễn phí có hạn mức chung cho cả hệ thống
      if (
        error instanceof ApiError &&
        error.status === Number(HttpStatus.TOO_MANY_REQUESTS)
      ) {
        throw new CustomException(
          HttpStatus.TOO_MANY_REQUESTS,
          'AI_PROVIDER_QUOTA',
          'Trợ lý phim đang quá tải, bạn thử lại sau nhé.',
        );
      }
      throw this.unavailable();
    }

    const finishReason = response.candidates?.[0]?.finishReason;
    if (
      response.promptFeedback?.blockReason ||
      finishReason === FinishReason.SAFETY
    ) {
      return {
        reply:
          'Mình chưa hỗ trợ được câu này. Bạn hỏi mình về phim hoặc lịch chiếu nhé.',
        suggestions: [],
      };
    }

    try {
      return advisorAnswerSchema.parse(JSON.parse(response.text ?? ''));
    } catch {
      this.logger.error(
        `Gemini trả dữ liệu không đúng định dạng (finishReason=${finishReason})`,
      );
      throw this.unavailable();
    }
  }

  private resolveSuggestions(
    catalog: IAdvisorCatalog,
    answer: IAdvisorAnswer,
  ): ISuggestedMovie[] {
    const movies = new Map(catalog.movies.map((movie) => [movie.id, movie]));
    const showtimes = new Map(catalog.showtimes.map((item) => [item.id, item]));
    const seen = new Set<number>();
    const now = Date.now();
    const result: ISuggestedMovie[] = [];

    for (const suggestion of answer.suggestions) {
      const movie = movies.get(suggestion.movieId);
      // Bỏ phim model tự bịa hoặc bị lặp
      if (!movie || seen.has(movie.id)) continue;
      seen.add(movie.id);

      result.push({
        movieId: movie.id,
        title: movie.title,
        posterUrl: movie.posterUrl,
        reason: suggestion.reason,
        showtimes: [...new Set(suggestion.showtimeIds)]
          .flatMap((id) => {
            const item = showtimes.get(id);
            // Suất phải đúng phim và chưa chiếu (cache có thể cũ vài phút)
            return item &&
              item.movieId === movie.id &&
              new Date(item.startTime).getTime() > now
              ? [
                  {
                    showtimeId: item.id,
                    startTime: item.startTime,
                    cinemaName: item.cinemaName,
                    format: item.format,
                    price: item.price,
                    seatsLeft: item.seatsLeft,
                  },
                ]
              : [];
          })
          .slice(0, MAX_SHOWTIMES_PER_SUGGESTION),
      });
      if (result.length === MAX_SUGGESTIONS) break;
    }

    return result;
  }

  private unavailable(): CustomException {
    return new CustomException(
      HttpStatus.SERVICE_UNAVAILABLE,
      'AI_UNAVAILABLE',
      'Trợ lý phim đang tạm nghỉ, bạn thử lại sau ít phút nhé.',
    );
  }
}
