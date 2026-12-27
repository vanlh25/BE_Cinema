import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  ManyToOne,
  OneToMany,
  JoinColumn,
  Unique,
  CreateDateColumn,
  UpdateDateColumn,
  Index,
} from 'typeorm';
import { EMovieFormat } from '../../movie/enums/movie.enum';
import { Movie } from '../../movie/entities/movie.entity';
import { Room } from '../../cinema/entities/room.entity';
import { Booking } from '../../booking/entities/booking.entity';
import { SeatHold } from '../../booking/entities/seat-hold.entity';
import {
  ELanguageVersion,
  EShowtimeStatus,
} from '../enums/EShowTimeStatus.enum';
import { Ticket } from '../../ticket/entities/ticket.entity';

@Entity('showtimes')
@Unique(['roomId', 'publicStartTime'])
@Index(['movieId', 'publicStartTime'])
@Index(['roomId', 'status'])
export class Showtime {
  @PrimaryGeneratedColumn()
  id: number;

  @Index()
  @Column()
  movieId: number;

  @Index()
  @Column()
  roomId: number;

  @Index()
  @Column({ type: 'timestamptz' })
  publicStartTime: Date;

  @Column({ type: 'timestamptz' })
  movieStartTime: Date;

  @Column({ type: 'timestamptz' })
  movieEndTime: Date;

  @Column({ type: 'timestamptz' })
  roomReleaseTime: Date;

  @Column({ type: 'integer' })
  preShowMinutes: number;

  @Column({ type: 'integer', default: 15 })
  postMovieBufferMinutes: number;

  @Column({ type: 'enum', enum: EMovieFormat })
  format: EMovieFormat;

  @Index()
  @Column({ type: 'enum', enum: EShowtimeStatus })
  status: EShowtimeStatus;

  @Column({
    type: 'enum',
    enum: ELanguageVersion,
    default: ELanguageVersion.SUBTITLED,
  })
  languageVersion: ELanguageVersion;

  // Suất bán trước ngày khởi chiếu chính thức của phim
  @Column({ default: false })
  isEarlyScreening: boolean;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;

  @ManyToOne(() => Movie, (movie) => movie.showtimes)
  @JoinColumn({ name: 'movieId' })
  movie: Movie;

  @ManyToOne(() => Room, (room) => room.showtimes)
  @JoinColumn({ name: 'roomId' })
  room: Room;

  @OneToMany(() => Booking, (booking) => booking.showtime)
  bookings: Booking[];

  @OneToMany(() => SeatHold, (seatHold) => seatHold.showtime)
  seatHolds: SeatHold[];

  @OneToMany(() => Ticket, (ticket) => ticket.showtime)
  tickets: Ticket[];
}
