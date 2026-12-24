import {
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  OneToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { Booking } from '../../booking/entities/booking.entity';
import { EScheduleChoice } from '../enums/payment.enum';

/** Lựa chọn của khách khi suất chiếu đã mua bị đổi giờ; đổi nhiều lần thì chỉ giữ lần mới nhất. */
@Entity('schedule_changes')
export class ScheduleChange {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ unique: true })
  bookingId: number;

  @Column({ type: 'timestamptz' })
  oldStartTime: Date;

  @Column({ type: 'timestamptz' })
  newStartTime: Date;

  // Quá thời điểm này mà khách chưa chọn thì coi như giữ vé
  @Column({ type: 'timestamptz' })
  deadline: Date;

  @Column({
    type: 'enum',
    enum: EScheduleChoice,
    default: EScheduleChoice.PENDING,
  })
  choice: EScheduleChoice;

  @Column({ type: 'timestamptz', nullable: true })
  decidedAt: Date | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @OneToOne(() => Booking)
  @JoinColumn({ name: 'bookingId' })
  booking: Booking;
}
