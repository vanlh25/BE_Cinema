import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

@Entity('news_posts')
@Index(['isPublished', 'publishedAt'])
export class NewsPost {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ length: 200 })
  title: string;

  // Phần cuối của địa chỉ bài viết, giữ nguyên khi đổi tiêu đề để đường dẫn cũ không hỏng
  @Column({ length: 220, unique: true })
  slug: string;

  @Column({ length: 400 })
  summary: string;

  // Chữ thuần, dòng trống ngăn các đoạn; không nhận HTML
  @Column({ type: 'text' })
  content: string;

  @Column({ type: 'varchar', length: 1000, nullable: true })
  coverUrl: string | null;

  @Column({ default: false })
  isPublished: boolean;

  @Column({ type: 'timestamptz', nullable: true })
  publishedAt: Date | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;
}
