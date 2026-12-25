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
import { EPointChange } from '../enums/loyalty.enum';

/** Một lần điểm của khách thay đổi; chỉ thêm, không sửa hay xóa. */
@Entity('point_transactions')
@Index(['userId', 'id'])
export class PointTransaction {
  @PrimaryGeneratedColumn()
  id: number;

  @Column()
  userId: number;

  @Index()
  @Column({ type: 'int', nullable: true })
  bookingId: number | null;

  @Column({ type: 'enum', enum: EPointChange })
  type: EPointChange;

  // Dương là cộng, âm là trừ
  @Column()
  amount: number;

  @Column()
  balanceAfter: number;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @ManyToOne(() => Booking, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'bookingId' })
  booking: Booking | null;
}
