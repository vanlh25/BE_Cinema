import { MigrationInterface, QueryRunner } from 'typeorm';

const METHOD_TABLES = ['payments', 'payment_transactions', 'refunds'];
const COUNTER_METHODS = ['BANK_TRANSFER', 'CARD'];
const OLD_METHODS = `'CASH', 'MOMO', 'VNPAY', 'PAYPAL', 'STRIPE'`;

/** Ca bán vé tại quầy và hai cách thu tiền mới: chuyển khoản, quẹt thẻ. */
export class AddCounterShifts1798800000001 implements MigrationInterface {
  name = 'AddCounterShifts1798800000001';

  public async up(queryRunner: QueryRunner): Promise<void> {
    for (const table of METHOD_TABLES) {
      for (const method of COUNTER_METHODS) {
        await queryRunner.query(
          `ALTER TYPE "${table}_method_enum" ADD VALUE IF NOT EXISTS '${method}'`,
        );
      }
    }
    await queryRunner.query(`
      CREATE TABLE "counter_shifts" (
        "id" SERIAL PRIMARY KEY,
        "staffId" integer NOT NULL,
        "cinemaId" integer NOT NULL,
        "openingCash" integer NOT NULL,
        "openedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "closedAt" TIMESTAMP WITH TIME ZONE,
        "closedById" integer,
        "countedCash" integer,
        "note" character varying(500),
        CONSTRAINT "CHK_counter_shifts_cash" CHECK ("openingCash" >= 0 AND ("countedCash" IS NULL OR "countedCash" >= 0)),
        CONSTRAINT "CHK_counter_shifts_closed" CHECK (("closedAt" IS NULL) = ("countedCash" IS NULL)),
        CONSTRAINT "FK_counter_shifts_staffId" FOREIGN KEY ("staffId") REFERENCES "users"("id"),
        CONSTRAINT "FK_counter_shifts_cinemaId" FOREIGN KEY ("cinemaId") REFERENCES "cinemas"("id"),
        CONSTRAINT "FK_counter_shifts_closedById" FOREIGN KEY ("closedById") REFERENCES "users"("id") ON DELETE SET NULL
      )
    `);
    // Mỗi nhân viên chỉ có một ca đang mở, kể cả khi bấm mở ca hai lần cùng lúc
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_counter_shifts_open_staff" ON "counter_shifts" ("staffId") WHERE "closedAt" IS NULL`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_counter_shifts_cinemaId_openedAt" ON "counter_shifts" ("cinemaId", "openedAt")`,
    );

    await queryRunner.query(
      `ALTER TABLE "payments" ADD "shiftId" integer, ADD "referenceCode" character varying(50)`,
    );
    await queryRunner.query(
      `ALTER TABLE "payments" ADD CONSTRAINT "FK_payments_shiftId" FOREIGN KEY ("shiftId") REFERENCES "counter_shifts"("id")`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_payments_shiftId" ON "payments" ("shiftId")`,
    );
    // Một mã chuyển khoản hoặc quẹt thẻ chỉ dùng được cho một đơn
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_payments_method_referenceCode" ON "payments" ("method", "referenceCode") WHERE "referenceCode" IS NOT NULL`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX "UQ_payments_method_referenceCode"`);
    await queryRunner.query(`DROP INDEX "IDX_payments_shiftId"`);
    await queryRunner.query(
      `ALTER TABLE "payments" DROP CONSTRAINT "FK_payments_shiftId"`,
    );
    await queryRunner.query(
      `ALTER TABLE "payments" DROP COLUMN "referenceCode", DROP COLUMN "shiftId"`,
    );
    await queryRunner.query(`DROP TABLE "counter_shifts"`);
    // Còn đơn trả bằng chuyển khoản hoặc thẻ thì lệnh đổi kiểu báo lỗi, nhờ vậy không mất dữ liệu
    for (const table of METHOD_TABLES) {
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
