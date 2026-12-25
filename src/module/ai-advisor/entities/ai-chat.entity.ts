import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryGeneratedColumn,
} from 'typeorm';

/** Cuộc trò chuyện hiện tại của một tài khoản, hết hạn sau 24 giờ kể từ câu hỏi đầu tiên. */
@Entity('ai_chats')
export class AiChat {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ unique: true })
  userId: number;

  @CreateDateColumn({ type: 'timestamptz' })
  startedAt: Date;
}
