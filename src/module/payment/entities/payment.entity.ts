import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  ManyToOne,
  OneToOne,
  JoinColumn,
  UpdateDateColumn,
  CreateDateColumn,
  Index,
} from 'typeorm';
import {
  EPaymentChannel,
  EPaymentMethod,
  EPaymentStatus,
} from '../enums/payment.enum';
import { CounterShift } from '../../shift/entities/counter-shift.entity';
import { Booking } from '../../booking/entities/booking.entity';

@Entity('payments')
export class Payment {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ unique: true })
  bookingId: number;

  @Column({ type: 'enum', enum: EPaymentMethod })
  method: EPaymentMethod;

  @Column({
    type: 'enum',
    enum: EPaymentChannel,
    default: EPaymentChannel.ONLINE,
  })
  channel: EPaymentChannel;

  @Column()
  amount: number;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;

  @Index()
  @Column({ nullable: true })
  transactionCode: string;

  @Index()
  @Column({
    type: 'enum',
    enum: EPaymentStatus,
    default: EPaymentStatus.PENDING,
  })
  status: EPaymentStatus;

  @Column({ type: 'timestamptz', nullable: true })
  paymentDate: Date;

  @Column({ nullable: true, length: 2048 })
  payUrl: string;

  @Index()
  @Column({ nullable: true })
  gatewayOrderId: string;

  // Ca bán vé đã thu khoản này, trống với đơn online
  @Index()
  @Column({ type: 'integer', nullable: true })
  shiftId: number | null;

  // Mã giao dịch in trên biên lai quẹt thẻ hoặc trong app ngân hàng
  @Column({ type: 'varchar', length: 50, nullable: true })
  referenceCode: string | null;

  @ManyToOne(() => CounterShift, { nullable: true })
  @JoinColumn({ name: 'shiftId' })
  shift: CounterShift | null;

  @OneToOne(() => Booking, (booking) => booking.payment)
  @JoinColumn({ name: 'bookingId' })
  booking: Booking;
}
