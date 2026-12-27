import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddPromotionConditions1798600000002 implements MigrationInterface {
  name = 'AddPromotionConditions1798600000002';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // Cột trống nghĩa là mã không có điều kiện đó
    await queryRunner.query(
      `ALTER TABLE "promotions" ADD "minOrderAmount" integer, ADD "maxDiscountAmount" integer, ADD "weekdays" integer array, ADD "cinemaIds" integer array`,
    );

    // Ba mã mẫu có mô tả chưa khớp cách áp dụng: 6 và 7 là thứ Bảy và Chủ nhật
    await queryRunner.query(
      `UPDATE "promotions" SET "weekdays" = '{6,7}' WHERE "code" = 'WEEKEND15'`,
    );
    await queryRunner.query(
      `UPDATE "promotions" SET "maxDiscountAmount" = 50000 WHERE "code" = 'CINEPULSE20'`,
    );
    await queryRunner.query(
      `UPDATE "promotions" SET "minOrderAmount" = 150000 WHERE "code" = 'GIAM30K'`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "promotions" DROP COLUMN "cinemaIds", DROP COLUMN "weekdays", DROP COLUMN "maxDiscountAmount", DROP COLUMN "minOrderAmount"`,
    );
  }
}
