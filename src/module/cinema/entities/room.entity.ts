import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  ManyToOne,
  OneToMany,
  JoinColumn,
  CreateDateColumn,
  UpdateDateColumn,
  Index,
} from 'typeorm';
import { ERoomType, ERoomStatus } from '../enums/cinema.enum';
import { Cinema } from './cinema.entity';
import { Seat } from './seat.entity';
import { Showtime } from '../../showtime/entities/showtime.entity';

@Entity('rooms')
export class Room {
  @PrimaryGeneratedColumn()
  id: number;

  @Index()
  @Column()
  cinemaId: number;

  @Column()
  name: string;

  @Column()
  totalSeats: number;

  // NEW: số hàng cố định theo loại phòng
  @Column({ type: 'int', default: 0 })
  rows: number;

  // NEW: số cột cố định theo loại phòng
  @Column({ type: 'int', default: 0 })
  columns: number;

  // NEW: true nếu là phòng couple
  @Column({ type: 'boolean', default: false })
  isCouple: boolean;

  @Column({ type: 'enum', enum: ERoomType })
  roomType: ERoomType;

  @Index()
  @Column({ type: 'enum', enum: ERoomStatus })
  status: ERoomStatus;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;

  @ManyToOne(() => Cinema, (cinema) => cinema.rooms)
  @JoinColumn({ name: 'cinemaId' })
  cinema: Cinema;

  @OneToMany(() => Seat, (seat) => seat.room)
  seats: Seat[];

  @OneToMany(() => Showtime, (showtime) => showtime.room)
  showtimes: Showtime[];
}
