import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  OneToMany,
  Index,
} from 'typeorm';
import { BookingConcession } from '../../booking/entities/booking-concession.entity';

@Entity('concession_products')
export class ConcessionProduct {
  @PrimaryGeneratedColumn()
  id: number;

  @Column()
  name: string;

  @Column({ type: 'text', nullable: true })
  description: string | null;

  @Column({ type: 'varchar', length: 500, nullable: true })
  imageUrl: string | null;

  @Column()
  price: number;

  @Column({ default: 0 })
  stockQuantity: number;

  @Index()
  @Column({ default: true })
  isActive: boolean;

  @OneToMany(
    () => BookingConcession,
    (bookingConcession) => bookingConcession.product,
  )
  bookingConcessions: BookingConcession[];
}
