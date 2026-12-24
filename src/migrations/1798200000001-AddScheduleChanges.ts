import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddScheduleChanges1798200000001 implements MigrationInterface {
  name = 'AddScheduleChanges1798200000001';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // Lựa chọn giữ vé hay hoàn tiền của từng đơn khi rạp đổi giờ chiếu
    await queryRunner.query(
      `CREATE TYPE "schedule_changes_choice_enum" AS ENUM('PENDING', 'KEPT', 'REFUNDED')`,
    );
    await queryRunner.query(`
      CREATE TABLE "schedule_changes" (
        "id" SERIAL PRIMARY KEY,
        "bookingId" integer NOT NULL,
        "oldStartTime" TIMESTAMP WITH TIME ZONE NOT NULL,
        "newStartTime" TIMESTAMP WITH TIME ZONE NOT NULL,
        "deadline" TIMESTAMP WITH TIME ZONE NOT NULL,
        "choice" "schedule_changes_choice_enum" NOT NULL DEFAULT 'PENDING',
        "decidedAt" TIMESTAMP WITH TIME ZONE,
        "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "UQ_schedule_changes_bookingId" UNIQUE ("bookingId"),
        CONSTRAINT "FK_schedule_changes_bookingId" FOREIGN KEY ("bookingId") REFERENCES "bookings"("id")
      )
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "schedule_changes"`);
    await queryRunner.query(`DROP TYPE "schedule_changes_choice_enum"`);
  }
}
