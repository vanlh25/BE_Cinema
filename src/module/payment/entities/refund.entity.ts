import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { Booking } from '../../booking/entities/booking.entity';
import { User } from '../../users/entities/user.entity';
import {
  EPaymentMethod,
  ERefundReason,
  ERefundStatus,
} from '../enums/payment.enum';

/** Một khoản tiền rạp phải trả lại khách, từ lúc phát sinh đến khi quản lý chuyển xong. */
@Entity('refunds')
@Index(['status', 'createdAt'])
@Index('UQ_refunds_paymentTransactionId', ['paymentTransactionId'], {
  unique: true,
  where: '"paymentTransactionId" IS NOT NULL',
})
@Index('UQ_refunds_direct_booking', ['bookingId'], {
  unique: true,
  where: '"paymentTransactionId" IS NULL',
})
export class Refund {
  @PrimaryGeneratedColumn()
  id: number;

  @Index()
  @Column()
  bookingId: number;

  // Để trống khi tiền không đi qua cổng (tiền mặt) hoặc đơn cũ chưa lưu từng lần thanh toán
  @Column({ type: 'integer', nullable: true })
  paymentTransactionId: number | null;

  @Column({ type: 'enum', enum: EPaymentMethod })
  method: EPaymentMethod;

  @Column()
  amount: number;

  @Column({ type: 'enum', enum: ERefundReason })
  reason: ERefundReason;

  @Column({ type: 'enum', enum: ERefundStatus, default: ERefundStatus.PENDING })
  status: ERefundStatus;

  // Mã giao dịch thu tiền, quản lý cần để tìm trên trang của cổng
  @Column({ type: 'varchar', nullable: true })
  paymentCode: string | null;

  // Mã giao dịch hoàn tiền do quản lý nhập
  @Column({ type: 'varchar', length: 100, nullable: true })
  refundCode: string | null;

  @Column({ type: 'varchar', length: 500, nullable: true })
  note: string | null;

  @Column({ type: 'integer', nullable: true })
  processedById: number | null;

  @Column({ type: 'timestamptz', nullable: true })
  refundedAt: Date | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @ManyToOne(() => Booking)
  @JoinColumn({ name: 'bookingId' })
  booking: Booking;

  @ManyToOne(() => User, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'processedById' })
  processedBy: User | null;
}
