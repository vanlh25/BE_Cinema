import { Column, Entity, PrimaryColumn, UpdateDateColumn } from 'typeorm';

export const PRICE_SETTINGS_ID = 1;

/** Các khoản cộng và giảm so với bảng giá gốc, tính bằng đồng. Bảng chỉ có một dòng. */
@Entity('price_settings')
export class PriceSettings {
  @PrimaryColumn({ default: PRICE_SETTINGS_ID })
  id: number;

  // Cộng cho ghế VIP đặt trong phòng thường hoặc IMAX
  @Column({ type: 'int' })
  vipSeatSurcharge: number;

  // Cộng cho cả ghế đôi, sau khi đã tính giá hai người
  @Column({ type: 'int' })
  coupleSeatSurcharge: number;

  @Column({ type: 'int' })
  format3dSurcharge: number;

  // Cộng thêm trên giá cuối tuần khi suất chiếu vào ngày lễ
  @Column({ type: 'int' })
  holidaySurcharge: number;

  @Column({ type: 'int' })
  studentDiscount: number;

  @Column({ type: 'int' })
  childDiscount: number;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;
}
