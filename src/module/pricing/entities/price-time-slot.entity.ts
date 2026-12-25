import { Column, Entity, PrimaryGeneratedColumn } from 'typeorm';

/** Mức cộng hoặc trừ theo giờ bắt đầu suất, áp dụng tới khi khung kế tiếp bắt đầu. */
@Entity('price_time_slots')
export class PriceTimeSlot {
  @PrimaryGeneratedColumn()
  id: number;

  // Giờ Việt Nam dạng HH:mm, so sánh được như chuỗi
  @Column({ type: 'varchar', length: 5, unique: true })
  startTime: string;

  @Column({ type: 'int' })
  amount: number;
}
