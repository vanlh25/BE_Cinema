import { MigrationInterface, QueryRunner } from 'typeorm';

/** Bổ sung chỉ mục cho các khóa ngoại dùng để lọc theo rạp, nhân viên và phim. */
export class AddMissingIndexes1799000000000 implements MigrationInterface {
  name = 'AddMissingIndexes1799000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE INDEX "IDX_users_cinemaId" ON "users" ("cinemaId")`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_counter_shifts_staffId" ON "counter_shifts" ("staffId")`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_favorite_movies_movieId" ON "favorite_movies" ("movieId")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX "IDX_favorite_movies_movieId"`);
    await queryRunner.query(`DROP INDEX "IDX_counter_shifts_staffId"`);
    await queryRunner.query(`DROP INDEX "IDX_users_cinemaId"`);
  }
}
