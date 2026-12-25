import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { Booking } from '../../booking/entities/booking.entity';
import {
  EPaymentMethod,
  EPaymentStatus,
  ERefundReason,
} from '../enums/payment.enum';

/**
 * Một lần khách mở cổng thanh toán. Một đơn có thể có nhiều lần thử,
 * bảng payments chỉ giữ kết quả tổng hợp của đơn.
 */
@Entity('payment_transactions')
@Index(['status', 'createdAt'])
export class PaymentTransaction {
  @PrimaryGeneratedColumn()
  id: number;

  @Index()
  @Column()
  bookingId: number;

  // Mã gửi sang cổng, mỗi lần thử một mã để cổng không từ chối vì trùng
  @Column({ type: 'varchar', length: 64, unique: true })
  gatewayOrderCode: string;

  // Mã đơn do cổng tự sinh (PayPal order id, Stripe session id)
  @Index()
  @Column({ type: 'varchar', nullable: true })
  gatewayOrderId: string | null;

  @Column({ type: 'enum', enum: EPaymentMethod })
  method: EPaymentMethod;

  @Column()
  amount: number;

  @Column({
    type: 'enum',
    enum: EPaymentStatus,
    default: EPaymentStatus.PENDING_PAYMENT,
  })
  status: EPaymentStatus;

  @Column({ type: 'varchar', length: 2048, nullable: true })
  payUrl: string | null;

  // Mã giao dịch của cổng, cần để đối soát và hoàn tiền
  @Column({ type: 'varchar', nullable: true })
  gatewayTransactionCode: string | null;

  // Số tiền cổng báo đã thu, có thể khác amount khi bị lệch
  @Column({ type: 'integer', nullable: true })
  receivedAmount: number | null;

  @Column({ type: 'enum', enum: ERefundReason, nullable: true })
  refundReason: ERefundReason | null;

  // VNPay bắt gửi lại đúng thời điểm tạo link khi tra cứu giao dịch
  @Column({ type: 'timestamptz', nullable: true })
  gatewayCreatedAt: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  paidAt: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  lastCheckedAt: Date | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;

  @ManyToOne(() => Booking)
  @JoinColumn({ name: 'bookingId' })
  booking: Booking;
}
