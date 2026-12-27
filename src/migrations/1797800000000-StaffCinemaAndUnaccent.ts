import { MigrationInterface, QueryRunner } from 'typeorm';

export class StaffCinemaAndUnaccent1797800000000 implements MigrationInterface {
  name = 'StaffCinemaAndUnaccent1797800000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // Bước 1: Bật unaccent để tìm phim không cần gõ dấu
    await queryRunner.query(`CREATE EXTENSION IF NOT EXISTS unaccent`);

    // Bước 2: Thêm rạp phụ trách cho nhân viên
    await queryRunner.query(`ALTER TABLE "users" ADD "cinemaId" integer`);
    await queryRunner.query(
      `ALTER TABLE "users" ADD CONSTRAINT "FK_users_cinemaId" FOREIGN KEY ("cinemaId") REFERENCES "cinemas"("id") ON DELETE SET NULL`,
    );

    // Bước 3: Chia đều nhân viên hiện có vào các rạp đang hoạt động để họ vẫn soát được vé
    await queryRunner.query(`
      WITH staff AS (
        SELECT "id", row_number() OVER (ORDER BY "id") - 1 AS position FROM "users" WHERE "role" = 'STAFF'
      ), venues AS (
        SELECT "id", row_number() OVER (ORDER BY "id") - 1 AS position, count(*) OVER () AS total
        FROM "cinemas" WHERE "status" = 'ACTIVE'
      )
      UPDATE "users" SET "cinemaId" = venues."id"
      FROM staff JOIN venues ON venues.position = staff.position % venues.total
      WHERE "users"."id" = staff."id"
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "users" DROP CONSTRAINT "FK_users_cinemaId"`,
    );
    await queryRunner.query(`ALTER TABLE "users" DROP COLUMN "cinemaId"`);
  }
}
