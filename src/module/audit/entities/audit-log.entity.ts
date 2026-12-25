import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';

/** Một thao tác thay đổi dữ liệu của quản lý hoặc nhân viên; chỉ thêm, không sửa hay xóa. */
@Entity('audit_logs')
@Index(['actorId', 'createdAt'])
@Index(['area', 'createdAt'])
export class AuditLog {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ type: 'int', nullable: true })
  actorId: number | null;

  // Lưu tên và vai trò lúc thao tác, vì sau này tài khoản có thể đổi vai trò
  @Column({ length: 120 })
  actorName: string;

  @Column({ length: 20 })
  actorRole: string;

  @Column({ length: 30 })
  area: string;

  @Column({ length: 120 })
  action: string;

  @Column({ type: 'varchar', length: 80, nullable: true })
  targetId: string | null;

  @Column({ type: 'jsonb', default: {} })
  details: Record<string, unknown>;

  @Column({ type: 'varchar', length: 64, nullable: true })
  ipAddress: string | null;

  @Index()
  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;
}
