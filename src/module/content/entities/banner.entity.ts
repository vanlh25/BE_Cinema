import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryGeneratedColumn,
} from 'typeorm';

@Entity('banners')
export class Banner {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ length: 150 })
  title: string;

  @Column({ length: 1000 })
  imageUrl: string;

  // Trang trong web (bắt đầu bằng /) hoặc địa chỉ https; trống thì banner không bấm được
  @Column({ type: 'varchar', length: 500, nullable: true })
  linkUrl: string | null;

  // Số nhỏ đứng trước
  @Column({ default: 0 })
  sortOrder: number;

  @Column({ type: 'date', nullable: true })
  startDate: string | null;

  @Column({ type: 'date', nullable: true })
  endDate: string | null;

  @Column({ default: true })
  isActive: boolean;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;
}
