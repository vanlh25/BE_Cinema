import { Column, Entity, PrimaryGeneratedColumn } from 'typeorm';

@Entity('holidays')
export class Holiday {
  @PrimaryGeneratedColumn()
  id: number;

  // Ngày theo lịch Việt Nam dạng YYYY-MM-DD
  @Column({ type: 'date', unique: true })
  date: string;

  @Column({ type: 'varchar', length: 100 })
  name: string;
}
