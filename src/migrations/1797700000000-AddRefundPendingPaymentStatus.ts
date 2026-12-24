import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddRefundPendingPaymentStatus1797700000000 implements MigrationInterface {
  name = 'AddRefundPendingPaymentStatus1797700000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // Trạng thái cho khoản tiền đã thu nhưng đơn không còn hiệu lực, chờ hoàn lại khách
    await queryRunner.query(
      `ALTER TYPE "public"."payments_status_enum" ADD VALUE IF NOT EXISTS 'REFUND_PENDING'`,
    );
  }

  public async down(): Promise<void> {
    // PostgreSQL không hỗ trợ xóa một giá trị khỏi enum, giữ nguyên là an toàn
  }
}
