import { MigrationInterface, QueryRunner } from 'typeorm';

/** Liên kết banner trang chủ với bộ phim được chọn và cho phép dùng poster gốc của phim khi không tải ảnh riêng. */
export class AddBannerMovieId1799100000000 implements MigrationInterface {
  name = 'AddBannerMovieId1799100000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "banners" ADD COLUMN IF NOT EXISTS "movieId" integer`,
    );
    await queryRunner.query(
      `ALTER TABLE "banners" ALTER COLUMN "imageUrl" DROP NOT NULL`,
    );
    await queryRunner.query(`
      DO $$
      BEGIN
        IF NOT EXISTS (
          SELECT 1 FROM pg_constraint WHERE conname = 'FK_banners_movieId'
        ) THEN
          ALTER TABLE "banners"
            ADD CONSTRAINT "FK_banners_movieId"
            FOREIGN KEY ("movieId") REFERENCES "movies"("id") ON DELETE CASCADE;
        END IF;
      END $$;
    `);
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_banners_movieId" ON "banners" ("movieId")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_banners_movieId"`);
    await queryRunner.query(
      `ALTER TABLE "banners" DROP CONSTRAINT IF EXISTS "FK_banners_movieId"`,
    );
    await queryRunner.query(
      `ALTER TABLE "banners" DROP COLUMN IF EXISTS "movieId"`,
    );
  }
}
