import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import { ENV_VARS } from '../../constants/env.constants';
import { ApiResponse } from '../../core/dto/ApiResponse.dto';
import { CustomException } from '../../core/exceptions/custom.exception';
import { RedisService } from '../redis/redis.service';
import {
  AdvisorCatalogService,
  IAdvisorCatalog,
} from './advisor-catalog.service';
import {
  advisorAnswerSchema,
  buildSystemPrompt,
  formatVietnamTime,
  IAdvisorAnswer,
} from './advisor-prompt';
import {
  AI_MAX_OUTPUT_TOKENS,
  ANTHROPIC_CLIENT,
  DAY_SECONDS,
  DEFAULT_AI_MODEL,
  MAX_SHOWTIMES_PER_SUGGESTION,
  MAX_SUGGESTIONS,
  MINUTE_SECONDS,
  USER_REQUESTS_PER_DAY,
  USER_REQUESTS_PER_MINUTE,
} from './ai-advisor.constants';
import { ChatRequestDto, EChatRole } from './dto/chat.dto';

export interface ISuggestedShowtime {
  showtimeId: number;
  startTime: string;
  cinemaName: string;
  format: string;
}

export interface ISuggestedMovie {
  movieId: number;
  title: string;
  posterUrl: string | null;
  reason: string;
  showtimes: ISuggestedShowtime[];
}

export interface IAdvisorReply {
  reply: string;
  suggestions: ISuggestedMovie[];
}

@Injectable()
export class AiAdvisorService {
  private readonly logger = new Logger(AiAdvisorService.name);

  constructor(
    @Inject(ANTHROPIC_CLIENT) private readonly anthropic: Anthropic | null,
    private readonly catalogService: AdvisorCatalogService,
    private readonly redisService: RedisService,
    private readonly config: ConfigService,
  ) {}

  /**
   * Trả lời một câu hỏi tư vấn phim dựa trên dữ liệu thật của rạp.
   *
   * @param userId ID người hỏi lấy từ JWT, dùng để giới hạn số lượt
   * @param dto Câu hỏi và lịch sử hội thoại gần nhất
   * @returns Câu trả lời kèm thẻ phim đã đối chiếu lại với cơ sở dữ liệu
   * @throws CustomException (429) Khi hết lượt hỏi
   * @throws CustomException (503) Khi chưa cấu hình hoặc dịch vụ AI gặp lỗi
   */
  async chat(
    userId: number,
    dto: ChatRequestDto,
  ): Promise<ApiResponse<IAdvisorReply>> {
    // Bước 1: Chưa có key thì báo sớm, không trừ lượt của khách
    if (!this.anthropic) {
      throw this.unavailable();
    }

    // Bước 2: Giới hạn theo tài khoản để một người không dùng hết hạn mức chi phí
    await this.assertQuota(userId);

    // Bước 3: Nạp phim và suất chiếu thật rồi gọi model
    const catalog = await this.catalogService.getCatalog();
    const answer = await this.askModel(this.anthropic, catalog, dto);

    // Bước 4: Đối chiếu lại mọi ID, thông tin trên thẻ lấy từ cơ sở dữ liệu
    return new ApiResponse(true, 'Trợ lý đã trả lời', {
      reply: answer.reply.trim(),
      suggestions: this.resolveSuggestions(catalog, answer),
    });
  }

  private async assertQuota(userId: number): Promise<void> {
    const perMinute = await this.redisService.incrementWithTtl(
      `ai-advisor:minute:${userId}`,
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
      `ai-advisor:day:${userId}`,
      DAY_SECONDS,
    );
    if (perDay > USER_REQUESTS_PER_DAY) {
      throw new CustomException(
        HttpStatus.TOO_MANY_REQUESTS,
        'AI_DAILY_LIMIT',
        'Bạn đã dùng hết lượt hỏi hôm nay, hẹn bạn vào ngày mai.',
      );
    }
  }

  private async askModel(
    client: Anthropic,
    catalog: IAdvisorCatalog,
    dto: ChatRequestDto,
  ): Promise<IAdvisorAnswer> {
    const model =
      this.config.get<string>(ENV_VARS.AI_MODEL)?.trim() || DEFAULT_AI_MODEL;
    const history = dto.history ?? [];
    // Hội thoại gửi lên model phải bắt đầu bằng lượt của khách
    const firstUserIndex = history.findIndex(
      (item) => item.role === EChatRole.USER,
    );
    const pastTurns = firstUserIndex < 0 ? [] : history.slice(firstUserIndex);
    // Chỉ dòng Opus hỗ trợ tự chuyển model dự phòng khi câu hỏi bị từ chối
    const fallbackOptions = model.startsWith('claude-opus')
      ? {
          betas: ['server-side-fallback-2026-07-01'],
          fallbacks: 'default' as const,
        }
      : {};

    let response: Anthropic.Beta.Messages.BetaMessage;
    try {
      response = await client.beta.messages.create({
        ...fallbackOptions,
        model,
        max_tokens: AI_MAX_OUTPUT_TOKENS,
        output_config: {
          effort: 'low',
          format: betaZodOutputFormat(advisorAnswerSchema),
        },
        system: [
          {
            type: 'text',
            text: buildSystemPrompt(catalog),
            cache_control: { type: 'ephemeral' },
          },
        ],
        messages: [
          ...pastTurns.map((item) => ({
            role: item.role,
            content: item.content,
          })),
          {
            role: 'user' as const,
            content: `(Bây giờ là ${formatVietnamTime(new Date())}, giờ Việt Nam)\n${dto.message}`,
          },
        ],
      });
    } catch (error) {
      // Chỉ ghi mã lỗi, không trả chi tiết nhà cung cấp ra client
      this.logger.error(
        error instanceof Anthropic.APIError
          ? `Claude API lỗi ${error.status ?? 'kết nối'}: ${error.message}`
          : `Không gọi được Claude API: ${String(error)}`,
      );
      throw this.unavailable();
    }

    if (response.stop_reason === 'refusal') {
      return {
        reply: 'Mình chưa hỗ trợ được câu này. Bạn hỏi mình về phim hoặc lịch chiếu nhé.',
        suggestions: [],
      };
    }

    const text = response.content
      .map((block) => (block.type === 'text' ? block.text : ''))
      .join('');
    try {
      return advisorAnswerSchema.parse(JSON.parse(text));
    } catch {
      this.logger.error(
        `Claude trả dữ liệu không đúng định dạng (stop_reason=${response.stop_reason})`,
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
