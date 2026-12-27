import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddGuestCheckout1798500000000 implements MigrationInterface {
  name = 'AddGuestCheckout1798500000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // Ghế có thể do khách chưa có tài khoản giữ, nhận diện bằng phiên khách
    await queryRunner.query(
      `ALTER TABLE "seat_holds" ALTER COLUMN "userId" DROP NOT NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE "seat_holds" ADD "guestSessionId" character varying(66)`,
    );
    await queryRunner.query(
      `ALTER TABLE "seat_holds" ADD CONSTRAINT "CHK_seat_holds_owner" CHECK ("userId" IS NOT NULL OR "guestSessionId" IS NOT NULL)`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_seat_holds_guestSessionId" ON "seat_holds" ("guestSessionId")`,
    );

    // Thông tin liên hệ của người mua không có tài khoản
    await queryRunner.query(
      `ALTER TABLE "bookings" ADD "guestSessionId" character varying(66), ADD "guestName" character varying(120), ADD "guestPhone" character varying(15), ADD "guestEmail" character varying(255)`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_bookings_guestSessionId" ON "bookings" ("guestSessionId")`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_bookings_guestPhone" ON "bookings" ("guestPhone")`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_bookings_guestEmail" ON "bookings" ("guestEmail")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "bookings" DROP COLUMN "guestEmail", DROP COLUMN "guestPhone", DROP COLUMN "guestName", DROP COLUMN "guestSessionId"`,
    );
    await queryRunner.query(
      `ALTER TABLE "seat_holds" DROP CONSTRAINT "CHK_seat_holds_owner"`,
    );
    // Cố ý báo lỗi khi còn ghế của khách không tài khoản, để không âm thầm xóa vé đã bán
    await queryRunner.query(
      `ALTER TABLE "seat_holds" ALTER COLUMN "userId" SET NOT NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE "seat_holds" DROP COLUMN "guestSessionId"`,
    );
  }
}
