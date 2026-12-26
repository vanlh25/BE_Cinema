import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { Movie } from '../../movie/entities/movie.entity';

@Entity('banners')
export class Banner {
  @PrimaryGeneratedColumn()
  id: number;

  @Index()
  @Column({ type: 'integer', nullable: true })
  movieId: number | null;

  @ManyToOne(() => Movie, { nullable: true, onDelete: 'CASCADE' })
  @JoinColumn({ name: 'movieId' })
  movie: Movie | null;

  @Column({ length: 150 })
  title: string;

  // Ảnh riêng cho banner; để trống sẽ dùng poster gốc của phim
  @Column({ type: 'varchar', length: 1000, nullable: true })
  imageUrl: string | null;

  // Trang trong web (bắt đầu bằng /) hoặc địa chỉ https; trống thì dẫn tới trang phim
  @Column({ type: 'varchar', length: 500, nullable: true })
  linkUrl: string | null;

  // Số nhỏ đứng trước
  @Column({ default: 0 })
  sortOrder: number;

  @Column({ type: 'date', nullable: true })
  startDate: string | null;

  @Column({ type: 'date', nullable: true })
  endDate: string | null;

  @Column({ default: true })
  isActive: boolean;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;
}
