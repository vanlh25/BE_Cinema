import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryColumn,
} from 'typeorm';
import { Movie } from '../../movie/entities/movie.entity';

@Entity('favorite_movies')
export class FavoriteMovie {
  @PrimaryColumn()
  userId: number;

  @Index('IDX_favorite_movies_movieId')
  @PrimaryColumn()
  movieId: number;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  // Trống nghĩa là khách còn đang chờ phim mở bán
  @Column({ type: 'timestamptz', nullable: true })
  notifiedAt: Date | null;

  @ManyToOne(() => Movie, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'movieId' })
  movie: Movie;
}
