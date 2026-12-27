import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Tách kho bắp nước dùng chung thành kho của từng rạp.
 * Cột "stockQuantity" cũ được giữ lại trong database để lùi phiên bản không mất số liệu.
 */
export class AddConcessionStocks1798800000000 implements MigrationInterface {
  name = 'AddConcessionStocks1798800000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "concession_stocks" (
        "id" SERIAL PRIMARY KEY,
        "cinemaId" integer NOT NULL,
        "productId" integer NOT NULL,
        "quantity" integer NOT NULL DEFAULT 0,
        CONSTRAINT "CHK_concession_stocks_quantity" CHECK ("quantity" >= 0),
        CONSTRAINT "UQ_concession_stocks_cinema_product" UNIQUE ("cinemaId", "productId"),
        CONSTRAINT "FK_concession_stocks_cinemaId" FOREIGN KEY ("cinemaId") REFERENCES "cinemas"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_concession_stocks_productId" FOREIGN KEY ("productId") REFERENCES "concession_products"("id") ON DELETE CASCADE
      )
    `);
    await queryRunner.query(
      `CREATE INDEX "IDX_concession_stocks_productId" ON "concession_stocks" ("productId")`,
    );
    // Mỗi rạp bắt đầu với đúng số tồn đang dùng chung
    await queryRunner.query(`
      INSERT INTO "concession_stocks" ("cinemaId", "productId", "quantity")
      SELECT c."id", p."id", GREATEST(p."stockQuantity", 0)
      FROM "cinemas" c CROSS JOIN "concession_products" p
    `);

    // Bắp nước được giao một lần cho cả đơn
    await queryRunner.query(
      `ALTER TABLE "bookings" ADD "concessionsDeliveredAt" TIMESTAMP WITH TIME ZONE, ADD "concessionsDeliveredById" integer`,
    );
    await queryRunner.query(
      `ALTER TABLE "bookings" ADD CONSTRAINT "FK_bookings_concessionsDeliveredById" FOREIGN KEY ("concessionsDeliveredById") REFERENCES "users"("id") ON DELETE SET NULL`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "bookings" DROP CONSTRAINT "FK_bookings_concessionsDeliveredById"`,
    );
    await queryRunner.query(
      `ALTER TABLE "bookings" DROP COLUMN "concessionsDeliveredById", DROP COLUMN "concessionsDeliveredAt"`,
    );
    await queryRunner.query(`DROP TABLE "concession_stocks"`);
  }
}
