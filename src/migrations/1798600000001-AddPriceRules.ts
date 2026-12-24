import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddPriceRules1798600000001 implements MigrationInterface {
  name = 'AddPriceRules1798600000001';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // Bảng này luôn chỉ có một dòng
    await queryRunner.query(`
      CREATE TABLE "price_settings" (
        "id" integer NOT NULL DEFAULT 1,
        "vipSeatSurcharge" integer NOT NULL,
        "coupleSeatSurcharge" integer NOT NULL,
        "format3dSurcharge" integer NOT NULL,
        "holidaySurcharge" integer NOT NULL,
        "studentDiscount" integer NOT NULL,
        "childDiscount" integer NOT NULL,
        "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "PK_price_settings" PRIMARY KEY ("id"),
        CONSTRAINT "CHK_price_settings_single" CHECK ("id" = 1)
      )`);
    await queryRunner.query(
      `INSERT INTO "price_settings" ("vipSeatSurcharge", "coupleSeatSurcharge", "format3dSurcharge", "holidaySurcharge", "studentDiscount", "childDiscount") VALUES (20000, 20000, 20000, 20000, 20000, 30000)`,
    );

    // Mỗi khung giờ kéo dài tới lúc khung kế tiếp bắt đầu nên không bao giờ chồng nhau
    await queryRunner.query(`
      CREATE TABLE "price_time_slots" (
        "id" SERIAL NOT NULL,
        "startTime" character varying(5) NOT NULL,
        "amount" integer NOT NULL,
        CONSTRAINT "PK_price_time_slots" PRIMARY KEY ("id"),
        CONSTRAINT "UQ_price_time_slots_startTime" UNIQUE ("startTime")
      )`);
    await queryRunner.query(
      `INSERT INTO "price_time_slots" ("startTime", "amount") VALUES ('00:00', -10000), ('12:00', 0), ('17:00', 10000), ('22:00', -10000)`,
    );

    await queryRunner.query(`
      CREATE TABLE "holidays" (
        "id" SERIAL NOT NULL,
        "date" date NOT NULL,
        "name" character varying(100) NOT NULL,
        CONSTRAINT "PK_holidays" PRIMARY KEY ("id"),
        CONSTRAINT "UQ_holidays_date" UNIQUE ("date")
      )`);
    await queryRunner.query(`
      INSERT INTO "holidays" ("date", "name") VALUES
        ('2027-01-01', 'Tết Dương lịch'),
        ('2027-04-16', 'Giỗ Tổ Hùng Vương'),
        ('2027-04-30', 'Ngày Giải phóng miền Nam'),
        ('2027-05-01', 'Quốc tế Lao động'),
        ('2027-09-01', 'Quốc khánh'),
        ('2027-09-02', 'Quốc khánh')`);

    // Đối tượng khách được chốt cùng giá lúc tạo đơn, rồi ghi sang vé
    await queryRunner.query(
      `CREATE TYPE "public"."audience_type_enum" AS ENUM('ADULT', 'STUDENT', 'CHILD')`,
    );
    await queryRunner.query(
      `ALTER TABLE "seat_holds" ADD "audienceType" "public"."audience_type_enum" NOT NULL DEFAULT 'ADULT'`,
    );
    await queryRunner.query(
      `ALTER TABLE "tickets" ADD "audienceType" "public"."audience_type_enum" NOT NULL DEFAULT 'ADULT'`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "tickets" DROP COLUMN "audienceType"`);
    await queryRunner.query(
      `ALTER TABLE "seat_holds" DROP COLUMN "audienceType"`,
    );
    await queryRunner.query(`DROP TYPE "public"."audience_type_enum"`);
    await queryRunner.query(`DROP TABLE "holidays"`);
    await queryRunner.query(`DROP TABLE "price_time_slots"`);
    await queryRunner.query(`DROP TABLE "price_settings"`);
  }
}
