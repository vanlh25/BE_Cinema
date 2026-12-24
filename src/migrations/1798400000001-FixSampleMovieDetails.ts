import { MigrationInterface, QueryRunner } from 'typeorm';

// Ngôn ngữ gốc bị nhập sai trong dữ liệu mẫu
const LANGUAGE_FIXES: ReadonlyArray<
  [title: string, wrong: string, right: string]
> = [
  ['Kung Fu Soccer', 'Tiếng Thái - Phụ đề Việt', 'Tiếng Trung - Phụ đề Việt'],
  ['Evil Dead Burn', 'Tiếng Pháp - Phụ đề Việt', 'Tiếng Anh - Phụ đề Việt'],
  [
    "Lee Cronin's The Mummy",
    'Tiếng Tây Ban Nha - Phụ đề Việt',
    'Tiếng Anh - Phụ đề Việt',
  ],
];

const FAMILY_ANIMATION = 'Shaun the Sheep: The Beast of Mossy Bottom';

export class FixSampleMovieDetails1798400000001 implements MigrationInterface {
  name = 'FixSampleMovieDetails1798400000001';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // Chỉ sửa khi giá trị còn đúng như dữ liệu mẫu, không ghi đè nội dung quản lý đã nhập
    for (const [title, wrong, right] of LANGUAGE_FIXES) {
      await queryRunner.query(
        `UPDATE "movies" SET "language" = $3 WHERE "title" = $1 AND "language" = $2`,
        [title, wrong, right],
      );
    }
    // Phim hoạt hình cho gia đình bị gắn 13+
    await queryRunner.query(
      `UPDATE "movies" SET "ageRating" = 'P', "ageLimit" = 0 WHERE "title" = $1 AND "ageLimit" = 13`,
      [FAMILY_ANIMATION],
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    for (const [title, wrong, right] of LANGUAGE_FIXES) {
      await queryRunner.query(
        `UPDATE "movies" SET "language" = $2 WHERE "title" = $1 AND "language" = $3`,
        [title, wrong, right],
      );
    }
    await queryRunner.query(
      `UPDATE "movies" SET "ageRating" = 'T13', "ageLimit" = 13 WHERE "title" = $1 AND "ageLimit" = 0`,
      [FAMILY_ANIMATION],
    );
  }
}
