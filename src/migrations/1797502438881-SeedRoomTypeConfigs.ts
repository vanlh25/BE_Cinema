import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Migration khởi tạo dữ liệu cấu hình sơ đồ ghế cố định cho 4 loại phòng chiếu
 * bằng cú pháp upsert chuẩn PostgreSQL (ON CONFLICT DO UPDATE).
 */
export class SeedRoomTypeConfigs1797502438881 implements MigrationInterface {
  name = 'SeedRoomTypeConfigs1797502438881';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // Dùng ON CONFLICT ("roomType") để chạy lặp an toàn (idempotent) trên PostgreSQL
    await queryRunner.query(`
      INSERT INTO "room_type_configs" ("roomType", "rows", "columns", "totalSeats", "isCouple", "createdAt", "updatedAt")
      VALUES
        ('STANDARD', 8, 10, 80, false, NOW(), NOW()),
        ('VIP',      4, 10, 40, false, NOW(), NOW()),
        ('IMAX',    10, 12, 120, false, NOW(), NOW()),
        ('COUPLE',   2, 10, 20, true, NOW(), NOW())
      ON CONFLICT ("roomType") DO UPDATE SET
        "rows" = EXCLUDED."rows",
        "columns" = EXCLUDED."columns",
        "totalSeats" = EXCLUDED."totalSeats",
        "isCouple" = EXCLUDED."isCouple",
        "updatedAt" = NOW();
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DELETE FROM "room_type_configs"
      WHERE "roomType" IN ('STANDARD', 'VIP', 'IMAX', 'COUPLE');
    `);
  }
}
