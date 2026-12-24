import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  OneToMany,
  CreateDateColumn,
  UpdateDateColumn,
  Index,
} from 'typeorm';
import { EMovieStatus } from '../enums/movie.enum';
import { Showtime } from '../../showtime/entities/showtime.entity';
import { Promotion } from '../../promotion/entities/promotion.entity';

@Entity('movies')
export class Movie {
  @PrimaryGeneratedColumn()
  id: number;

  @Column()
  title: string;

  @Index()
  @Column()
  genre: string;

  @Column()
  durationMinutes: number;

  @Column({ nullable: true })
  director: string;

  @Column({ nullable: true })
  cast: string;

  @Index()
  @Column({ type: 'date', nullable: true })
  releaseDate: Date;

  @Column({ type: 'date', nullable: true })
  screeningEndDate: Date | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;

  @Column({ type: 'text', nullable: true })
  description: string;

  @Column({ nullable: true })
  language: string;

  @Column({ nullable: true })
  ageLimit: number;

  @Column({ nullable: true })
  posterUrl: string;

  @Column({ nullable: true })
  trailerUrl: string;

  @Index()
  @Column({ type: 'enum', enum: EMovieStatus })
  status: EMovieStatus;

  @OneToMany(() => Showtime, (showtime) => showtime.movie)
  showtimes: Showtime[];

  @OneToMany(() => Promotion, (promotion) => promotion.movie)
  promotions: Promotion[];
}
