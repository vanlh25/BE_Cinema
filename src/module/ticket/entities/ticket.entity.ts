import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  ManyToOne,
  JoinColumn,
  CreateDateColumn,
  Index,
} from 'typeorm';
import { Booking } from '../../booking/entities/booking.entity';
import { Seat } from '../../cinema/entities/seat.entity';
import { EAudienceType } from '../../pricing/enums/pricing.enum';
import { TicketPrice } from './ticket-price.entity';
import { Showtime } from '../../showtime/entities/showtime.entity';
import { ETicketStatus } from '../enums/ticket.enum';
import { User } from '../../users/entities/user.entity';

@Entity('tickets')
// Vé đã hủy không giữ chỗ nữa, nhờ đó ghế được trả lại có thể bán cho người khác
@Index('UQ_tickets_active_seat', ['showtimeId', 'seatId'], {
  unique: true,
  where: `"status" <> 'CANCELLED'`,
})
@Index(['showtimeId', 'status'])
export class Ticket {
  @PrimaryGeneratedColumn()
  id: number;

  @Index()
  @Column()
  bookingId: number;

  @Index()
  @Column()
  seatId: number;

  @Index()
  @Column()
  ticketPriceId: number;

  @Index()
  @Column()
  showtimeId: number;

  @Column({ type: 'varchar', unique: true, nullable: true })
  qrCode: string | null;

  @Column()
  price: number;

  @Column({
    type: 'enum',
    enum: EAudienceType,
    enumName: 'audience_type_enum',
    default: EAudienceType.ADULT,
  })
  audienceType: EAudienceType;

  @Column({ default: false })
  isCheckedIn: boolean;

  @Column({ type: 'timestamptz', nullable: true })
  checkedInAt: Date | null;

  @Index()
  @Column({ type: 'integer', nullable: true })
  checkedInByStaffId: number | null;

  @Index()
  @Column({ type: 'enum', enum: ETicketStatus, default: ETicketStatus.ACTIVE })
  status: ETicketStatus;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @ManyToOne(() => Booking, (booking) => booking.tickets)
  @JoinColumn({ name: 'bookingId' })
  booking: Booking;

  @ManyToOne(() => Seat, (seat) => seat.tickets)
  @JoinColumn({ name: 'seatId' })
  seat: Seat;

  @ManyToOne(() => TicketPrice, (ticketPrice) => ticketPrice.tickets)
  @JoinColumn({ name: 'ticketPriceId' })
  ticketPrice: TicketPrice;

  @ManyToOne(() => Showtime, (showtime) => showtime.tickets)
  @JoinColumn({ name: 'showtimeId' })
  showtime: Showtime;

  @ManyToOne(() => User, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'checkedInByStaffId' })
  checkedInByStaff: User | null;
}
