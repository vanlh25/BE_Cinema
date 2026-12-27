import { MigrationInterface, QueryRunner } from 'typeorm';

export class LockSeatPrice1798100000001 implements MigrationInterface {
  name = 'LockSeatPrice1798100000001';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // Đơn cũ để trống hai cột này, lúc xuất vé sẽ đọc bảng giá như trước
    await queryRunner.query(
      `ALTER TABLE "seat_holds" ADD "price" integer, ADD "ticketPriceId" integer`,
    );
    await queryRunner.query(
      `ALTER TABLE "seat_holds" ADD CONSTRAINT "FK_seat_holds_ticketPriceId" FOREIGN KEY ("ticketPriceId") REFERENCES "ticket_prices"("id") ON DELETE SET NULL`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_seat_holds_ticketPriceId" ON "seat_holds" ("ticketPriceId")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX "IDX_seat_holds_ticketPriceId"`);
    await queryRunner.query(
      `ALTER TABLE "seat_holds" DROP CONSTRAINT "FK_seat_holds_ticketPriceId"`,
    );
    await queryRunner.query(
      `ALTER TABLE "seat_holds" DROP COLUMN "ticketPriceId", DROP COLUMN "price"`,
    );
  }
}
