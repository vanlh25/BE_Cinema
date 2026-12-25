import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  ManyToOne,
  OneToMany,
  OneToOne,
  JoinColumn,
  CreateDateColumn,
  Index,
} from 'typeorm';
import { EBookingStatus, EBookingSource } from '../enums/booking.enum';
import { User } from '../../users/entities/user.entity';
import { Showtime } from '../../showtime/entities/showtime.entity';
import { Promotion } from '../../promotion/entities/promotion.entity';
import { Ticket } from '../../ticket/entities/ticket.entity';
import { BookingConcession } from './booking-concession.entity';
import { Payment } from '../../payment/entities/payment.entity';
import { SeatHold } from './seat-hold.entity';

@Entity('bookings')
@Index(['showtimeId', 'status'])
@Index(['status', 'expiredAt'])
export class Booking {
  @PrimaryGeneratedColumn()
  id: number;

  @Index()
  @Column({ nullable: true })
  userId: number;

  // Người mua không có tài khoản; vẫn giữ sau khi vé được nhập vào tài khoản đăng ký sau
  @Index()
  @Column({ type: 'varchar', length: 66, nullable: true })
  guestSessionId: string | null;

  @Column({ type: 'varchar', length: 120, nullable: true })
  guestName: string | null;

  @Index()
  @Column({ type: 'varchar', length: 15, nullable: true })
  guestPhone: string | null;

  @Index()
  @Column({ type: 'varchar', length: 255, nullable: true })
  guestEmail: string | null;

  @Index()
  @Column({ nullable: true })
  staffId: number;

  @Index()
  @Column()
  showtimeId: number;

  @Index()
  @Column({ nullable: true })
  promotionId: number;

  @Column({ unique: true })
  bookingCode: string;

  // Tên ghế lúc đặt, ví dụ "A1, A2"; vẫn còn khi đơn hủy và ghế đã bán cho người khác
  @Column({ type: 'varchar', length: 255, nullable: true })
  seatLabels: string | null;

  @Column()
  totalAmount: number;

  @Column({ default: 0 })
  discountAmount: number;

  @Column({ default: 0 })
  pointsUsed: number;

  // Điểm đã cộng khi trả tiền; mỗi hạng một mức nên phải lưu để thu lại đúng số khi hoàn tiền
  @Column({ type: 'integer', default: 0 })
  pointsEarned: number;

  // Giờ chiếu đã nhắc khách; suất đổi giờ thì khác giá trị này nên khách được nhắc lại
  @Column({ type: 'timestamptz', nullable: true })
  remindedFor: Date | null;

  @Index()
  @Column({
    type: 'enum',
    enum: EBookingStatus,
    default: EBookingStatus.PENDING,
  })
  status: EBookingStatus;

  @Column({ type: 'enum', enum: EBookingSource })
  source: EBookingSource;

  @Column({ type: 'timestamptz', nullable: true })
  expiredAt: Date;

  // Bắp nước của đơn chỉ được giao một lần; trống là chưa giao
  @Column({ type: 'timestamptz', nullable: true })
  concessionsDeliveredAt: Date | null;

  @Column({ type: 'integer', nullable: true })
  concessionsDeliveredById: number | null;

  @Index()
  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @ManyToOne(() => User, (user) => user.bookings, { nullable: true })
  @JoinColumn({ name: 'userId' })
  user: User;

  @ManyToOne(() => User, (user) => user.staffBookings, { nullable: true })
  @JoinColumn({ name: 'staffId' })
  staff: User;

  @ManyToOne(() => Showtime, (showtime) => showtime.bookings)
  @JoinColumn({ name: 'showtimeId' })
  showtime: Showtime;

  @ManyToOne(() => Promotion, (promotion) => promotion.bookings, {
    nullable: true,
  })
  @JoinColumn({ name: 'promotionId' })
  promotion: Promotion;

  @OneToMany(() => Ticket, (ticket) => ticket.booking)
  tickets: Ticket[];

  @OneToMany(
    () => BookingConcession,
    (bookingConcession) => bookingConcession.booking,
  )
  bookingConcessions: BookingConcession[];

  @OneToMany(() => SeatHold, (seatHold) => seatHold.booking)
  seatHolds: SeatHold[];

  @OneToOne(() => Payment, (payment) => payment.booking)
  payment: Payment;
}
