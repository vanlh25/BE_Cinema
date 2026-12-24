import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddSeatTypesAndLayout1798600000000 implements MigrationInterface {
  name = 'AddSeatTypesAndLayout1798600000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // Loại ghế và ô trên lưới của từng ghế; chỗ không có ghế nào chính là lối đi
    await queryRunner.query(
      `CREATE TYPE "public"."seats_seattype_enum" AS ENUM('STANDARD', 'VIP', 'COUPLE')`,
    );
    await queryRunner.query(
      `ALTER TABLE "seats" ADD "seatType" "public"."seats_seattype_enum" NOT NULL DEFAULT 'STANDARD', ADD "gridRow" integer, ADD "gridColumn" integer, ADD "removedAt" TIMESTAMP WITH TIME ZONE`,
    );

    // Phòng VIP và phòng đôi giữ đúng loại ghế đang có; hàng giữa của phòng thường và IMAX thành ghế VIP
    await queryRunner.query(`
      UPDATE "seats" s SET "seatType" = 'VIP'
      FROM "rooms" r
      WHERE r."id" = s."roomId" AND (
        r."roomType" = 'VIP'
        OR (r."roomType" = 'STANDARD' AND s."row" IN ('D', 'E', 'F'))
        OR (r."roomType" = 'IMAX' AND s."row" IN ('E', 'F', 'G', 'H'))
      )`);
    await queryRunner.query(`
      UPDATE "seats" s SET "seatType" = 'COUPLE'
      FROM "rooms" r WHERE r."id" = s."roomId" AND r."roomType" = 'COUPLE'`);

    // Chừa một cột trống làm lối đi giữa phòng; ghế đôi chiếm hai cột. Số ghế và tên ghế không đổi
    await queryRunner.query(`
      UPDATE "seats" s SET
        "gridRow" = ascii(s."row") - 64,
        "gridColumn" = (s."number" - 1) * (CASE WHEN r."roomType" = 'COUPLE' THEN 2 ELSE 1 END) + 1
          + (CASE WHEN r."columns" >= 6 AND s."number" > r."columns" / 2 THEN 1 ELSE 0 END)
      FROM "rooms" r
      WHERE r."id" = s."roomId" AND s."row" ~ '^[A-Z]$'`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "seats" DROP COLUMN "removedAt", DROP COLUMN "gridColumn", DROP COLUMN "gridRow", DROP COLUMN "seatType"`,
    );
    await queryRunner.query(`DROP TYPE "public"."seats_seattype_enum"`);
  }
}
