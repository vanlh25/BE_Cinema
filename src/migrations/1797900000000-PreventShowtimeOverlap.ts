import { MigrationInterface, QueryRunner } from 'typeorm';

export class PreventShowtimeOverlap1797900000000 implements MigrationInterface {
  name = 'PreventShowtimeOverlap1797900000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // btree_gist cho phép kết hợp so sánh bằng (roomId) với giao khoảng thời gian trong một ràng buộc
    await queryRunner.query(`CREATE EXTENSION IF NOT EXISTS btree_gist`);
    await queryRunner.query(
      `ALTER TABLE "showtimes" ADD CONSTRAINT "EXCL_showtimes_room_time" EXCLUDE USING gist ("roomId" WITH =, tstzrange("publicStartTime", "roomReleaseTime") WITH &&) WHERE ("status" <> 'CANCELLED')`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "showtimes" DROP CONSTRAINT "EXCL_showtimes_room_time"`,
    );
  }
}
