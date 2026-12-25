import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  ManyToOne,
  OneToMany,
  JoinColumn,
  Index,
} from 'typeorm';
import { EDiscountType } from '../enums/promotion.enum';
import { Movie } from '../../movie/entities/movie.entity';
import { Booking } from '../../booking/entities/booking.entity';

@Entity('promotions')
@Index('UQ_promotions_owner_birthdayYear', ['ownerUserId', 'birthdayYear'], {
  unique: true,
})
export class Promotion {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ unique: true })
  code: string;

  @Column({ nullable: true })
  description: string;

  @Column({ type: 'enum', enum: EDiscountType })
  discountType: EDiscountType;

  @Column()
  discountValue: number;

  @Index()
  @Column({ nullable: true })
  movieId: number;

  @Column({ type: 'date' })
  startDate: Date;

  @Column({ type: 'date' })
  endDate: Date;

  @Column({ nullable: true })
  maxUsage: number;

  @Column({ default: 0 })
  usedCount: number;

  @Index()
  @Column({ default: true })
  isActive: boolean;

  // Tổng vé và bắp nước tối thiểu để dùng được mã
  @Column({ type: 'int', nullable: true })
  minOrderAmount: number | null;

  // Trần tiền giảm của mã theo phần trăm
  @Column({ type: 'int', nullable: true })
  maxDiscountAmount: number | null;

  // Thứ của suất chiếu, 1 là thứ Hai và 7 là Chủ nhật; trống là mọi ngày
  @Column({ type: 'int', array: true, nullable: true })
  weekdays: number[] | null;

  // Các rạp áp dụng; trống là mọi rạp
  @Column({ type: 'int', array: true, nullable: true })
  cinemaIds: number[] | null;

  // Mã riêng của một khách; trống là mã chung
  @Column({ type: 'int', nullable: true })
  ownerUserId: number | null;

  // Năm tặng mã sinh nhật, mỗi khách mỗi năm một mã
  @Column({ type: 'int', nullable: true })
  birthdayYear: number | null;

  @ManyToOne(() => Movie, (movie) => movie.promotions, { nullable: true })
  @JoinColumn({ name: 'movieId' })
  movie: Movie;

  @OneToMany(() => Booking, (booking) => booking.promotion)
  bookings: Booking[];
}
