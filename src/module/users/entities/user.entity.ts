import { Entity, PrimaryGeneratedColumn, Column, OneToMany, CreateDateColumn, Index } from 'typeorm';
import { EUserRole, EUserStatus } from '../enums/user.enum';
import { Booking } from '../../booking/entities/booking.entity';
import { SeatHold } from '../../booking/entities/seat-hold.entity';
import { Notification } from '../../notification/entities/notification.entity';

@Entity('users')
export class User {
  @PrimaryGeneratedColumn()
  id: number;

  @Column()
  fullName: string;

  @Column({ type: 'date', nullable: true })
  dateOfBirth: Date | null;

  @Column({ type: 'varchar', nullable: true })
  gender: string | null;

  @Index()
  @Column({ type: 'varchar', nullable: true })
  phone: string | null;

  @Column({ unique: true })
  email: string;

  @Column({ select: false })
  password: string;

  @Index()
  @Column({ type: 'enum', enum: EUserRole })
  role: EUserRole;

  @Index()
  @Column({ type: 'enum', enum: EUserStatus, default: EUserStatus.ACTIVE })
  status: EUserStatus;

  @Column({ default: 0 })
  loyaltyPoints: number;

  @Index()
  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  // Ẩn tokenVersion khỏi kết quả query mặc định để không làm lộ dữ liệu phiên nội bộ
  @Column({ default: 0, select: false })
  tokenVersion: number;

  @OneToMany(() => Booking, (booking) => booking.user)
  bookings: Booking[];

  @OneToMany(() => Booking, (booking) => booking.staff)
  staffBookings: Booking[];

  @OneToMany(() => SeatHold, (seatHold) => seatHold.user)
  seatHolds: SeatHold[];

  @OneToMany(() => Notification, (notification) => notification.user)
  notifications: Notification[];
}