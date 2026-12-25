import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { EChatRole } from '../dto/chat.dto';
import type { ISuggestedMovie } from '../ai-advisor.types';
import { AiChat } from './ai-chat.entity';

@Entity('ai_chat_messages')
@Index(['chatId', 'id'])
export class AiChatMessage {
  @PrimaryGeneratedColumn()
  id: number;

  @Column()
  chatId: number;

  @Column({ type: 'varchar', length: 10 })
  role: EChatRole;

  @Column({ type: 'text' })
  content: string;

  // Thẻ phim đi kèm câu trả lời, để tải lại trang vẫn thấy đủ
  @Column({ type: 'jsonb', default: [] })
  suggestions: ISuggestedMovie[];

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @ManyToOne(() => AiChat, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'chatId' })
  chat: AiChat;
}
