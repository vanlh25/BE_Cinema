import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  ManyToOne,
  OneToMany,
  JoinColumn,
  Unique,
  Index,
} from 'typeorm';
import { Room } from './room.entity';
import { SeatHold } from '../../booking/entities/seat-hold.entity';
import { Ticket } from '../../ticket/entities/ticket.entity';
import { ESeatStatus, ESeatType } from '../enums/cinema.enum';

@Entity('seats')
@Unique(['roomId', 'row', 'number'])
export class Seat {
  @PrimaryGeneratedColumn()
  id: number;

  @Index()
  @Column()
  roomId: number;

  @Column()
  row: string;

  @Column()
  number: number;

  @Column({ nullable: true })
  label: string;

  @Column({ type: 'enum', enum: ESeatStatus, default: ESeatStatus.EMPTY })
  status: ESeatStatus;

  @Column({ type: 'enum', enum: ESeatType, default: ESeatType.STANDARD })
  seatType: ESeatType;

  // Ô trên lưới sơ đồ, đếm từ 1; ghế đôi chiếm thêm ô bên phải
  @Column({ type: 'int', nullable: true })
  gridRow: number | null;

  @Column({ type: 'int', nullable: true })
  gridColumn: number | null;

  // Ghế đã gỡ khỏi sơ đồ nhưng còn vé cũ nên không xóa được
  @Column({ type: 'timestamptz', nullable: true })
  removedAt: Date | null;

  @ManyToOne(() => Room, (room) => room.seats)
  @JoinColumn({ name: 'roomId' })
  room: Room;

  @OneToMany(() => SeatHold, (seatHold) => seatHold.seat)
  seatHolds: SeatHold[];

  @OneToMany(() => Ticket, (ticket) => ticket.seat)
  tickets: Ticket[];
}
