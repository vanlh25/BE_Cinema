import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddPaymentTransactions1798100000000 implements MigrationInterface {
  name = 'AddPaymentTransactions1798100000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // Bước 1: Tạo bảng lưu từng lần khách mở cổng thanh toán
    await queryRunner.query(
      `CREATE TYPE "payment_transactions_method_enum" AS ENUM('CASH', 'MOMO', 'VNPAY', 'PAYPAL')`,
    );
    await queryRunner.query(
      `CREATE TYPE "payment_transactions_status_enum" AS ENUM('PENDING', 'PENDING_PAYMENT', 'SUCCESS', 'FAILED', 'REFUND_PENDING')`,
    );
    await queryRunner.query(
      `CREATE TYPE "payment_transactions_refundreason_enum" AS ENUM('DUPLICATE_PAYMENT', 'LATE_PAYMENT', 'AMOUNT_MISMATCH', 'SHOWTIME_CANCELLED')`,
    );
    await queryRunner.query(`
      CREATE TABLE "payment_transactions" (
        "id" SERIAL PRIMARY KEY,
        "bookingId" integer NOT NULL,
        "gatewayOrderCode" character varying(64) NOT NULL,
        "gatewayOrderId" character varying,
        "method" "payment_transactions_method_enum" NOT NULL,
        "amount" integer NOT NULL,
        "status" "payment_transactions_status_enum" NOT NULL DEFAULT 'PENDING_PAYMENT',
        "payUrl" character varying(2048),
        "gatewayTransactionCode" character varying,
        "receivedAmount" integer,
        "refundReason" "payment_transactions_refundreason_enum",
        "gatewayCreatedAt" TIMESTAMP WITH TIME ZONE,
        "paidAt" TIMESTAMP WITH TIME ZONE,
        "lastCheckedAt" TIMESTAMP WITH TIME ZONE,
        "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "UQ_payment_transactions_gatewayOrderCode" UNIQUE ("gatewayOrderCode"),
        CONSTRAINT "FK_payment_transactions_bookingId" FOREIGN KEY ("bookingId") REFERENCES "bookings"("id")
      )
    `);
    await queryRunner.query(
      `CREATE INDEX "IDX_payment_transactions_bookingId" ON "payment_transactions" ("bookingId")`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_payment_transactions_gatewayOrderId" ON "payment_transactions" ("gatewayOrderId")`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_payment_transactions_status_createdAt" ON "payment_transactions" ("status", "createdAt")`,
    );

    // Bước 2: Chép các link còn dở sang bảng mới, link cũ dùng chính mã đơn làm mã giao dịch
    await queryRunner.query(`
      INSERT INTO "payment_transactions"
        ("bookingId", "gatewayOrderCode", "gatewayOrderId", "method", "amount", "status", "payUrl", "createdAt")
      SELECT p."bookingId", b."bookingCode", NULLIF(p."gatewayOrderId", ''),
        p."method"::text::"payment_transactions_method_enum", p."amount", 'PENDING_PAYMENT', p."payUrl", p."createdAt"
      FROM "payments" p JOIN "bookings" b ON b."id" = p."bookingId"
      WHERE p."status" = 'PENDING_PAYMENT' AND p."method" <> 'CASH'
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "payment_transactions"`);
    await queryRunner.query(
      `DROP TYPE "payment_transactions_refundreason_enum"`,
    );
    await queryRunner.query(`DROP TYPE "payment_transactions_status_enum"`);
    await queryRunner.query(`DROP TYPE "payment_transactions_method_enum"`);
  }
}
