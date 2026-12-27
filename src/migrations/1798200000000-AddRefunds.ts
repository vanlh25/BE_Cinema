import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddRefunds1798200000000 implements MigrationInterface {
  name = 'AddRefunds1798200000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // Bước 1: Thêm trạng thái đã hoàn; giá trị enum mới chỉ dùng được sau khi migration này kết thúc
    await queryRunner.query(
      `ALTER TYPE "payments_status_enum" ADD VALUE IF NOT EXISTS 'REFUNDED'`,
    );
    await queryRunner.query(
      `ALTER TYPE "payment_transactions_status_enum" ADD VALUE IF NOT EXISTS 'REFUNDED'`,
    );
    await queryRunner.query(
      `ALTER TYPE "payment_transactions_refundreason_enum" ADD VALUE IF NOT EXISTS 'SCHEDULE_CHANGED'`,
    );

    // Bước 2: Mỗi dòng là một khoản tiền phải trả cho khách, kể cả tiền mặt tại quầy
    await queryRunner.query(
      `CREATE TYPE "refunds_method_enum" AS ENUM('CASH', 'MOMO', 'VNPAY', 'PAYPAL')`,
    );
    await queryRunner.query(
      `CREATE TYPE "refunds_reason_enum" AS ENUM('DUPLICATE_PAYMENT', 'LATE_PAYMENT', 'AMOUNT_MISMATCH', 'SHOWTIME_CANCELLED', 'SCHEDULE_CHANGED')`,
    );
    await queryRunner.query(
      `CREATE TYPE "refunds_status_enum" AS ENUM('PENDING', 'REFUNDED')`,
    );
    await queryRunner.query(`
      CREATE TABLE "refunds" (
        "id" SERIAL PRIMARY KEY,
        "bookingId" integer NOT NULL,
        "paymentTransactionId" integer,
        "method" "refunds_method_enum" NOT NULL,
        "amount" integer NOT NULL,
        "reason" "refunds_reason_enum" NOT NULL,
        "status" "refunds_status_enum" NOT NULL DEFAULT 'PENDING',
        "paymentCode" character varying,
        "refundCode" character varying(100),
        "note" character varying(500),
        "processedById" integer,
        "refundedAt" TIMESTAMP WITH TIME ZONE,
        "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "CHK_refunds_amount" CHECK ("amount" > 0),
        CONSTRAINT "FK_refunds_bookingId" FOREIGN KEY ("bookingId") REFERENCES "bookings"("id"),
        CONSTRAINT "FK_refunds_paymentTransactionId" FOREIGN KEY ("paymentTransactionId") REFERENCES "payment_transactions"("id"),
        CONSTRAINT "FK_refunds_processedById" FOREIGN KEY ("processedById") REFERENCES "users"("id") ON DELETE SET NULL
      )
    `);
    await queryRunner.query(
      `CREATE INDEX "IDX_refunds_bookingId" ON "refunds" ("bookingId")`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_refunds_status_createdAt" ON "refunds" ("status", "createdAt")`,
    );
    // Một lần thu tiền chỉ được hoàn một lần
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_refunds_paymentTransactionId" ON "refunds" ("paymentTransactionId") WHERE "paymentTransactionId" IS NOT NULL`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_refunds_direct_booking" ON "refunds" ("bookingId") WHERE "paymentTransactionId" IS NULL`,
    );

    // Bước 3: Chép các khoản đang chờ hoàn từ trước sang bảng mới
    await queryRunner.query(`
      INSERT INTO "refunds" ("bookingId", "paymentTransactionId", "method", "amount", "reason", "paymentCode", "createdAt")
      SELECT t."bookingId", t."id", t."method"::text::"refunds_method_enum", COALESCE(NULLIF(t."receivedAmount", 0), t."amount"),
        COALESCE(t."refundReason"::text, 'LATE_PAYMENT')::"refunds_reason_enum", t."gatewayTransactionCode", COALESCE(t."paidAt", t."createdAt")
      FROM "payment_transactions" t WHERE t."status" = 'REFUND_PENDING'
    `);
    await queryRunner.query(`
      INSERT INTO "refunds" ("bookingId", "method", "amount", "reason", "paymentCode", "createdAt")
      SELECT p."bookingId", p."method"::text::"refunds_method_enum", p."amount", 'SHOWTIME_CANCELLED', p."transactionCode", p."updatedAt"
      FROM "payments" p
      WHERE p."status" = 'REFUND_PENDING' AND p."amount" > 0
        AND NOT EXISTS (SELECT 1 FROM "refunds" r WHERE r."bookingId" = p."bookingId")
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // Giá trị thêm vào enum không xóa được trong PostgreSQL, giữ lại không gây ảnh hưởng
    await queryRunner.query(`DROP TABLE "refunds"`);
    await queryRunner.query(`DROP TYPE "refunds_status_enum"`);
    await queryRunner.query(`DROP TYPE "refunds_reason_enum"`);
    await queryRunner.query(`DROP TYPE "refunds_method_enum"`);
  }
}
