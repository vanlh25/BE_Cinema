import { MigrationInterface, QueryRunner } from 'typeorm';

// Bổ sung thể loại cho các phim đang và sắp chiếu trong dữ liệu mẫu, vốn chỉ có một thể loại mỗi phim
const SAMPLE_GENRES: ReadonlyArray<[title: string, genres: string[]]> = [
  [
    'The Hunger Games: Sunrise on the Reaping',
    ['Hành động', 'Phiêu lưu', 'Khoa học viễn tưởng'],
  ],
  ['Clayface', ['Kinh dị', 'Khoa học viễn tưởng', 'Giật gân']],
  ['Street Fighter', ['Hành động', 'Phiêu lưu']],
  [
    'Shaun the Sheep: The Beast of Mossy Bottom',
    ['Hoạt hình', 'Hài', 'Gia đình'],
  ],
  ['Resident Evil', ['Kinh dị', 'Hành động']],
  ['Kung Fu Soccer', ['Hài', 'Thể thao', 'Hành động']],
  ['The Odyssey', ['Hành động', 'Phiêu lưu', 'Giả tưởng']],
  ['Supergirl', ['Hành động', 'Phiêu lưu', 'Khoa học viễn tưởng']],
  ['Disclosure Day', ['Khoa học viễn tưởng', 'Giật gân']],
  ['Masters of the Universe', ['Hành động', 'Giả tưởng', 'Phiêu lưu']],
  ['Hope: Vùng tử địa', ['Kinh dị', 'Giật gân']],
  ['Verity', ['Giật gân', 'Bí ẩn']],
  ['Mortal Kombat II', ['Hành động', 'Giả tưởng']],
  ['The Devil Wears Prada 2', ['Hài', 'Chính kịch']],
  ["Lee Cronin's The Mummy", ['Kinh dị', 'Giả tưởng']],
  ['Project Hail Mary', ['Khoa học viễn tưởng', 'Phiêu lưu']],
  ['Scream 7', ['Kinh dị', 'Bí ẩn', 'Giật gân']],
  ['28 Years Later: The Bone Temple', ['Kinh dị', 'Khoa học viễn tưởng']],
  [
    'Spider-Man: Brand New Day',
    ['Hành động', 'Phiêu lưu', 'Khoa học viễn tưởng'],
  ],
  ['Michael', ['Tiểu sử', 'Âm nhạc', 'Chính kịch']],
  [
    'The Lord of the Rings: The Hunt for Gollum',
    ['Giả tưởng', 'Phiêu lưu', 'Hành động'],
  ],
  ['Star Wars: Starfighter', ['Khoa học viễn tưởng', 'Phiêu lưu', 'Hành động']],
  [
    'Godzilla x Kong: Supernova',
    ['Hành động', 'Khoa học viễn tưởng', 'Phiêu lưu'],
  ],
  ['Gatto', ['Hoạt hình', 'Gia đình']],
];

export class AddCustomerCatalogFields1798400000000 implements MigrationInterface {
  name = 'AddCustomerCatalogFields1798400000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // Bước 1: Nhiều thể loại; cột genre cũ giữ lại làm chuỗi hiển thị "Hành động, Phiêu lưu"
    await queryRunner.query(
      `ALTER TABLE "movies" ADD "genres" text[] NOT NULL DEFAULT '{}'`,
    );
    await queryRunner.query(`UPDATE "movies" SET "genres" = ARRAY["genre"]`);
    for (const [title, genres] of SAMPLE_GENRES) {
      await queryRunner.query(
        `UPDATE "movies" SET "genres" = $2::text[], "genre" = array_to_string($2::text[], ', ')
         WHERE "title" = $1 AND "status" <> 'STOPPED'`,
        [title, genres],
      );
    }
    await queryRunner.query(
      `CREATE INDEX "IDX_movies_genres" ON "movies" USING GIN ("genres")`,
    );

    // Bước 2: Phân loại độ tuổi theo quy định tại Việt Nam, thay cho một con số
    await queryRunner.query(
      `CREATE TYPE "movies_agerating_enum" AS ENUM('P', 'K', 'T13', 'T16', 'T18')`,
    );
    await queryRunner.query(
      `ALTER TABLE "movies" ADD "ageRating" "movies_agerating_enum" NOT NULL DEFAULT 'P'`,
    );
    await queryRunner.query(`
      UPDATE "movies" SET "ageRating" = (CASE
        WHEN "ageLimit" >= 18 THEN 'T18' WHEN "ageLimit" >= 16 THEN 'T16'
        WHEN "ageLimit" >= 13 THEN 'T13' ELSE 'P' END)::"movies_agerating_enum"
    `);

    // Bước 3: Suất chiếu phụ đề, lồng tiếng hoặc nguyên bản tiếng Việt
    await queryRunner.query(
      `CREATE TYPE "showtimes_languageversion_enum" AS ENUM('SUBTITLED', 'DUBBED', 'ORIGINAL')`,
    );
    await queryRunner.query(
      `ALTER TABLE "showtimes" ADD "languageVersion" "showtimes_languageversion_enum" NOT NULL DEFAULT 'SUBTITLED'`,
    );
    await queryRunner.query(`
      UPDATE "showtimes" s SET "languageVersion" = 'ORIGINAL'
      FROM "movies" m WHERE m."id" = s."movieId" AND m."language" = 'Tiếng Việt'
    `);

    // Bước 4: Tỉnh thành để lọc rạp, lấy từ phần cuối địa chỉ đang có; ảnh rạp do quản lý tải lên
    await queryRunner.query(
      `ALTER TABLE "cinemas" ADD "city" character varying(60), ADD "imageUrl" character varying(500)`,
    );
    await queryRunner.query(
      `UPDATE "cinemas" SET "city" = left(trim(regexp_replace("address", '^.*,', '')), 60)`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_cinemas_city" ON "cinemas" ("city")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "cinemas" DROP COLUMN "city", DROP COLUMN "imageUrl"`,
    );
    await queryRunner.query(
      `ALTER TABLE "showtimes" DROP COLUMN "languageVersion"`,
    );
    await queryRunner.query(`DROP TYPE "showtimes_languageversion_enum"`);
    await queryRunner.query(`ALTER TABLE "movies" DROP COLUMN "ageRating"`);
    await queryRunner.query(`DROP TYPE "movies_agerating_enum"`);
    await queryRunner.query(`ALTER TABLE "movies" DROP COLUMN "genres"`);
  }
}
