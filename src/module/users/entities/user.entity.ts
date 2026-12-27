import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  OneToMany,
  ManyToOne,
  JoinColumn,
  CreateDateColumn,
  Index,
} from 'typeorm';
import { EUserRole, EUserStatus } from '../enums/user.enum';
import { Booking } from '../../booking/entities/booking.entity';
import { SeatHold } from '../../booking/entities/seat-hold.entity';
import { Notification } from '../../notification/entities/notification.entity';
import { Cinema } from '../../cinema/entities/cinema.entity';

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

  // Mã tài khoản Google đã liên kết, trống khi khách chỉ dùng mật khẩu
  @Column({
    type: 'varchar',
    length: 64,
    nullable: true,
    unique: true,
    select: false,
  })
  googleId: string | null;

  @Index()
  @Column({ type: 'enum', enum: EUserRole })
  role: EUserRole;

  @Index()
  @Column({ type: 'enum', enum: EUserStatus, default: EUserStatus.ACTIVE })
  status: EUserStatus;

  @Column({ default: 0 })
  loyaltyPoints: number;

  // Rạp nhân viên được phân công soát vé; chỉ có ý nghĩa với vai trò STAFF
  @Index('IDX_users_cinemaId')
  @Column({ type: 'int', nullable: true })
  cinemaId: number | null;

  @ManyToOne(() => Cinema, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'cinemaId' })
  cinema?: Cinema;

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
