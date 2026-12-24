import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddEarlyScreeningAndSeatLabels1798300000000
  implements MigrationInterface
{
  name = 'AddEarlyScreeningAndSeatLabels1798300000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // Bước 1: Suất chiếu sớm; các suất cũ chưa từng được phép xếp trước ngày khởi chiếu nên để false
    await queryRunner.query(
      `ALTER TABLE "showtimes" ADD "isEarlyScreening" boolean NOT NULL DEFAULT false`,
    );

    // Bước 2: Lưu tên ghế ngay trên đơn, vì bản ghi giữ ghế bị thay khi ghế được bán lại
    await queryRunner.query(
      `ALTER TABLE "bookings" ADD "seatLabels" character varying(255)`,
    );
    await queryRunner.query(`
      UPDATE "bookings" b SET "seatLabels" = s."labels"
      FROM (
        SELECT x."bookingId", string_agg(x."label", ', ' ORDER BY x."row", x."number") AS "labels"
        FROM (
          SELECT t."bookingId", COALESCE(NULLIF(st."label", ''), st."row" || st."number") AS "label", st."row", st."number"
          FROM "tickets" t JOIN "seats" st ON st."id" = t."seatId"
          UNION
          SELECT h."bookingId", COALESCE(NULLIF(st."label", ''), st."row" || st."number"), st."row", st."number"
          FROM "seat_holds" h JOIN "seats" st ON st."id" = h."seatId" WHERE h."bookingId" IS NOT NULL
        ) x GROUP BY x."bookingId"
      ) s WHERE s."bookingId" = b."id"
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "bookings" DROP COLUMN "seatLabels"`);
    await queryRunner.query(
      `ALTER TABLE "showtimes" DROP COLUMN "isEarlyScreening"`,
    );
  }
}
