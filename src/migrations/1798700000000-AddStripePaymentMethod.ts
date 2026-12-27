import { MigrationInterface, QueryRunner } from 'typeorm';

const TABLES = ['payments', 'payment_transactions', 'refunds'];
const OLD_METHODS = `'CASH', 'MOMO', 'VNPAY', 'PAYPAL'`;

export class AddStripePaymentMethod1798700000000 implements MigrationInterface {
  name = 'AddStripePaymentMethod1798700000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    for (const table of TABLES) {
      await queryRunner.query(
        `ALTER TYPE "${table}_method_enum" ADD VALUE IF NOT EXISTS 'STRIPE'`,
      );
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // PostgreSQL không xóa được một giá trị enum nên phải tạo lại kiểu.
    // Còn đơn trả bằng Stripe thì lệnh đổi kiểu báo lỗi, nhờ vậy không mất dữ liệu
    for (const table of TABLES) {
      const type = `${table}_method_enum`;
      await queryRunner.query(`ALTER TYPE "${type}" RENAME TO "${type}_old"`);
      await queryRunner.query(`CREATE TYPE "${type}" AS ENUM(${OLD_METHODS})`);
      await queryRunner.query(
        `ALTER TABLE "${table}" ALTER COLUMN "method" TYPE "${type}" USING "method"::text::"${type}"`,
      );
      await queryRunner.query(`DROP TYPE "${type}_old"`);
    }
  }
}
