import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { Cinema } from '../../cinema/entities/cinema.entity';
import { User } from '../../users/entities/user.entity';

/** Ca thu tiền của một nhân viên tại quầy; closedAt trống nghĩa là ca đang mở. */
@Entity('counter_shifts')
@Index(['cinemaId', 'openedAt'])
@Index('UQ_counter_shifts_open_staff', ['staffId'], {
  unique: true,
  where: '"closedAt" IS NULL',
})
export class CounterShift {
  @PrimaryGeneratedColumn()
  id: number;

  @Index('IDX_counter_shifts_staffId')
  @Column()
  staffId: number;

  @Column()
  cinemaId: number;

  // Tiền lẻ có sẵn trong ngăn kéo đầu ca
  @Column()
  openingCash: number;

  @CreateDateColumn({ type: 'timestamptz' })
  openedAt: Date;

  @Column({ type: 'timestamptz', nullable: true })
  closedAt: Date | null;

  @Column({ type: 'integer', nullable: true })
  closedById: number | null;

  // Số tiền mặt đếm được lúc chốt ca
  @Column({ type: 'integer', nullable: true })
  countedCash: number | null;

  @Column({ type: 'varchar', length: 500, nullable: true })
  note: string | null;

  @ManyToOne(() => User)
  @JoinColumn({ name: 'staffId' })
  staff: User;

  @ManyToOne(() => Cinema)
  @JoinColumn({ name: 'cinemaId' })
  cinema: Cinema;
}
