import { Entity, PrimaryGeneratedColumn, Column, ManyToOne, JoinColumn, Unique, Index } from 'typeorm';
import { ESeatHoldStatus } from '../enums/booking.enum';
import { Booking } from './booking.entity';
import { Showtime } from '../../showtime/entities/showtime.entity';
import { Seat } from '../../cinema/entities/seat.entity';
import { User } from '../../users/entities/user.entity';

@Entity('seat_holds')
@Unique(['showtimeId', 'seatId'])
@Index(['showtimeId', 'status'])
export class SeatHold {
  @PrimaryGeneratedColumn()
  id: number;

  @Index()
  @Column({ nullable: true })
  bookingId: number;

  @Index()
  @Column()
  showtimeId: number;

  @Index()
  @Column()
  seatId: number;

  @Index()
  @Column()
  userId: number;

  @Column({ type: 'timestamptz' })
  heldAt: Date;

  @Column({ type: 'timestamptz' })
  expiredAt: Date;

  @Index()
  @Column({ type: 'enum', enum: ESeatHoldStatus, default: ESeatHoldStatus.HOLDING })
  status: ESeatHoldStatus;

  @ManyToOne(() => Booking, (booking) => booking.seatHolds, { nullable: true })
  @JoinColumn({ name: 'bookingId' })
  booking: Booking;

  @ManyToOne(() => Showtime, (showtime) => showtime.seatHolds)
  @JoinColumn({ name: 'showtimeId' })
  showtime: Showtime;

  @ManyToOne(() => Seat, (seat) => seat.seatHolds)
  @JoinColumn({ name: 'seatId' })
  seat: Seat;

  @ManyToOne(() => User, (user) => user.seatHolds)
  @JoinColumn({ name: 'userId' })
  user: User;
}
