import { MigrationInterface, QueryRunner } from 'typeorm';

export class Stage2SchemaHardening1797505000000 implements MigrationInterface {
  name = 'Stage2SchemaHardening1797505000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // Bước 1: Thêm ràng buộc UNIQUE cho mã QR vé và cột lưu nhân viên soát vé
    await queryRunner.query(
      `ALTER TABLE "tickets" ADD CONSTRAINT "UQ_tickets_qrCode" UNIQUE ("qrCode")`,
    );
    await queryRunner.query(
      `ALTER TABLE "tickets" ADD "checkedInByStaffId" integer`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_tickets_checkedInByStaffId" ON "tickets" ("checkedInByStaffId")`,
    );
    await queryRunner.query(
      `ALTER TABLE "tickets" ADD CONSTRAINT "FK_tickets_checkedInByStaffId" FOREIGN KEY ("checkedInByStaffId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE NO ACTION`,
    );

    // Bước 2: Mở rộng bảng sản phẩm bắp nước hỗ trợ mô tả, hình ảnh và trạng thái hoạt động (soft-disable)
    await queryRunner.query(
      `ALTER TABLE "concession_products" ADD "description" text`,
    );
    await queryRunner.query(
      `ALTER TABLE "concession_products" ADD "imageUrl" character varying(500)`,
    );
    await queryRunner.query(
      `ALTER TABLE "concession_products" ADD "isActive" boolean NOT NULL DEFAULT true`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_concession_products_isActive" ON "concession_products" ("isActive")`,
    );

    // Bước 3: Bổ sung chỉ mục phục vụ truy vấn danh sách thông báo và người dùng theo thời gian tạo
    await queryRunner.query(
      `CREATE INDEX "IDX_notifications_userId_createdAt" ON "notifications" ("userId", "createdAt")`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_users_createdAt" ON "users" ("createdAt")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX "public"."IDX_users_createdAt"`);
    await queryRunner.query(
      `DROP INDEX "public"."IDX_notifications_userId_createdAt"`,
    );

    await queryRunner.query(
      `DROP INDEX "public"."IDX_concession_products_isActive"`,
    );
    await queryRunner.query(
      `ALTER TABLE "concession_products" DROP COLUMN "isActive"`,
    );
    await queryRunner.query(
      `ALTER TABLE "concession_products" DROP COLUMN "imageUrl"`,
    );
    await queryRunner.query(
      `ALTER TABLE "concession_products" DROP COLUMN "description"`,
    );

    await queryRunner.query(
      `ALTER TABLE "tickets" DROP CONSTRAINT "FK_tickets_checkedInByStaffId"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_tickets_checkedInByStaffId"`,
    );
    await queryRunner.query(
      `ALTER TABLE "tickets" DROP COLUMN "checkedInByStaffId"`,
    );
    await queryRunner.query(
      `ALTER TABLE "tickets" DROP CONSTRAINT "UQ_tickets_qrCode"`,
    );
  }
}
