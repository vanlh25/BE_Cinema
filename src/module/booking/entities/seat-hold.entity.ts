import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  ManyToOne,
  JoinColumn,
  Unique,
  Index,
} from 'typeorm';
import { ESeatHoldStatus } from '../enums/booking.enum';
import { Booking } from './booking.entity';
import { Showtime } from '../../showtime/entities/showtime.entity';
import { Seat } from '../../cinema/entities/seat.entity';
import { TicketPrice } from '../../ticket/entities/ticket-price.entity';
import { EAudienceType } from '../../pricing/enums/pricing.enum';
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
  @Column({ type: 'integer', nullable: true })
  userId: number | null;

  // Bản băm phiên khách khi người giữ chưa có tài khoản
  @Index()
  @Column({ type: 'varchar', length: 66, nullable: true })
  guestSessionId: string | null;

  @Column({ type: 'timestamptz' })
  heldAt: Date;

  @Column({ type: 'timestamptz' })
  expiredAt: Date;

  @Index()
  @Column({
    type: 'enum',
    enum: ESeatHoldStatus,
    default: ESeatHoldStatus.HOLDING,
  })
  status: ESeatHoldStatus;

  // Giá vé chốt lúc tạo đơn; để trống khi ghế mới chỉ đang được giữ
  @Column({ type: 'integer', nullable: true })
  price: number | null;

  @Index()
  @Column({ type: 'integer', nullable: true })
  ticketPriceId: number | null;

  // Người lớn, học sinh hay trẻ em; chốt cùng lúc với giá
  @Column({
    type: 'enum',
    enum: EAudienceType,
    enumName: 'audience_type_enum',
    default: EAudienceType.ADULT,
  })
  audienceType: EAudienceType;

  @ManyToOne(() => TicketPrice, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'ticketPriceId' })
  ticketPrice: TicketPrice | null;

  @ManyToOne(() => Booking, (booking) => booking.seatHolds, { nullable: true })
  @JoinColumn({ name: 'bookingId' })
  booking: Booking;

  @ManyToOne(() => Showtime, (showtime) => showtime.seatHolds)
  @JoinColumn({ name: 'showtimeId' })
  showtime: Showtime;

  @ManyToOne(() => Seat, (seat) => seat.seatHolds)
  @JoinColumn({ name: 'seatId' })
  seat: Seat;

  @ManyToOne(() => User, (user) => user.seatHolds, { nullable: true })
  @JoinColumn({ name: 'userId' })
  user: User | null;
}
