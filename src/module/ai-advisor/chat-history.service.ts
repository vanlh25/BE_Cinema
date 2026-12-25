import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { DataSource, LessThanOrEqual, MoreThan, Repository } from 'typeorm';
import { DAY_SECONDS } from './ai-advisor.constants';
import {
  IAdvisorReply,
  ISavedChat,
  ISuggestedMovie,
} from './ai-advisor.types';
import { ChatHistoryItemDto, EChatRole } from './dto/chat.dto';
import { AiChatMessage } from './entities/ai-chat-message.entity';
import { AiChat } from './entities/ai-chat.entity';

const CHAT_LIFETIME_MS = DAY_SECONDS * 1000;

/** Lưu cuộc trò chuyện với trợ lý phim theo tài khoản, tự xóa sau 24 giờ. */
@Injectable()
export class ChatHistoryService {
  private readonly logger = new Logger(ChatHistoryService.name);

  constructor(
    @InjectRepository(AiChat)
    private readonly chatRepository: Repository<AiChat>,
    @InjectRepository(AiChatMessage)
    private readonly messageRepository: Repository<AiChatMessage>,
    @InjectDataSource()
    private readonly dataSource: DataSource,
  ) {}

  /** Cuộc trò chuyện còn hạn của tài khoản, rỗng khi chưa hỏi hoặc đã quá 24 giờ. */
  async getChat(userId: number): Promise<ISavedChat> {
    const chat = await this.findLiveChat(userId);
    if (!chat) {
      return { messages: [], expiresAt: null };
    }
    // Số tin bị chặn bởi giới hạn 50 câu hỏi mỗi ngày nên không cần phân trang
    const messages = await this.messageRepository.find({
      where: { chatId: chat.id },
      order: { id: 'ASC' },
    });
    return {
      messages: messages.map(({ id, role, content, suggestions }) => ({
        id,
        role,
        content,
        suggestions: this.dropPastShowtimes(suggestions),
      })),
      expiresAt: new Date(
        chat.startedAt.getTime() + CHAT_LIFETIME_MS,
      ).toISOString(),
    };
  }

  /** Các lượt gần nhất gửi kèm cho model, theo thứ tự cũ đến mới. */
  async getRecentTurns(
    userId: number,
    limit: number,
  ): Promise<ChatHistoryItemDto[]> {
    const chat = await this.findLiveChat(userId);
    if (!chat) {
      return [];
    }
    const latest = await this.messageRepository.find({
      where: { chatId: chat.id },
      order: { id: 'DESC' },
      take: limit,
    });
    return latest
      .reverse()
      .map(({ role, content }) => ({ role, content }));
  }

  /**
   * Lưu một lượt hỏi đáp. Hỏi khi cuộc trò chuyện cũ đã quá hạn thì mở cuộc mới.
   *
   * @param userId Tài khoản đang hỏi
   * @param question Câu hỏi của khách
   * @param answer Câu trả lời kèm thẻ phim
   */
  async saveTurn(
    userId: number,
    question: string,
    answer: IAdvisorReply,
  ): Promise<void> {
    await this.dataSource.transaction(async (manager) => {
      await manager.delete(AiChat, {
        userId,
        startedAt: LessThanOrEqual(this.expiryCutoff()),
      });
      // Hai tab cùng hỏi câu đầu tiên: tab sau dùng lại cuộc trò chuyện tab trước vừa tạo
      await manager
        .createQueryBuilder()
        .insert()
        .into(AiChat)
        .values({ userId })
        .orIgnore()
        .execute();
      // Khóa lại để lệnh xóa cuộc trò chuyện không chen vào giữa lúc đang lưu
      const chat = await manager.findOne(AiChat, {
        where: { userId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!chat) {
        return;
      }
      await manager.insert(AiChatMessage, [
        { chatId: chat.id, role: EChatRole.USER, content: question },
        {
          chatId: chat.id,
          role: EChatRole.ASSISTANT,
          content: answer.reply,
          suggestions: answer.suggestions,
        },
      ]);
    });
  }

  async clearChat(userId: number): Promise<void> {
    await this.chatRepository.delete({ userId });
  }

  /** Dọn các cuộc trò chuyện quá 24 giờ; chạy trùng trên nhiều máy chủ cũng không sao. */
  @Cron(CronExpression.EVERY_10_MINUTES)
  async deleteExpiredChats(): Promise<void> {
    const { affected } = await this.chatRepository.delete({
      startedAt: LessThanOrEqual(this.expiryCutoff()),
    });
    if (affected) {
      this.logger.log(`Đã xóa ${affected} cuộc trò chuyện quá 24 giờ`);
    }
  }

  private findLiveChat(userId: number): Promise<AiChat | null> {
    return this.chatRepository.findOne({
      where: { userId, startedAt: MoreThan(this.expiryCutoff()) },
    });
  }

  private expiryCutoff(): Date {
    return new Date(Date.now() - CHAT_LIFETIME_MS);
  }

  /** Mở lại câu trả lời cũ thì không mời khách đặt suất đã chiếu. */
  private dropPastShowtimes(suggestions: ISuggestedMovie[]): ISuggestedMovie[] {
    const now = Date.now();
    return suggestions.map((item) => ({
      ...item,
      showtimes: item.showtimes.filter(
        (showtime) => new Date(showtime.startTime).getTime() > now,
      ),
    }));
  }
}
