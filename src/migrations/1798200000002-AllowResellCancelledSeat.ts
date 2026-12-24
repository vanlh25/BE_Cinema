import { MigrationInterface, QueryRunner } from 'typeorm';

export class AllowResellCancelledSeat1798200000002 implements MigrationInterface {
  name = 'AllowResellCancelledSeat1798200000002';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // Vé đã hủy không còn chiếm ghế; vé còn hiệu lực vẫn bị chặn trùng tuyệt đối
    await queryRunner.query(
      `ALTER TABLE "tickets" DROP CONSTRAINT "UQ_80897fcb38122159f80dbda3925"`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_tickets_active_seat" ON "tickets" ("showtimeId", "seatId") WHERE "status" <> 'CANCELLED'`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX "UQ_tickets_active_seat"`);
    await queryRunner.query(
      `ALTER TABLE "tickets" ADD CONSTRAINT "UQ_80897fcb38122159f80dbda3925" UNIQUE ("showtimeId", "seatId")`,
    );
  }
}
