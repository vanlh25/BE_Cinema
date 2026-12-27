import {
  Column,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  Unique,
} from 'typeorm';
import { Cinema } from '../../cinema/entities/cinema.entity';
import { ConcessionProduct } from './concession-product.entity';

/** Số lượng còn lại của một sản phẩm tại một rạp; không có dòng nghĩa là hết hàng. */
@Entity('concession_stocks')
@Unique(['cinemaId', 'productId'])
export class ConcessionStock {
  @PrimaryGeneratedColumn()
  id: number;

  @Column()
  cinemaId: number;

  @Index()
  @Column()
  productId: number;

  @Column({ default: 0 })
  quantity: number;

  @ManyToOne(() => Cinema, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'cinemaId' })
  cinema: Cinema;

  @ManyToOne(() => ConcessionProduct, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'productId' })
  product: ConcessionProduct;
}
