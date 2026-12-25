import { MigrationInterface, QueryRunner } from 'typeorm';

/** Lịch sử điểm, ưu đãi sinh nhật, đánh giá, phim yêu thích, nhắc giờ chiếu, chat AI và đăng nhập Google. */
export class AddMembershipFeatures1798900000000 implements MigrationInterface {
  name = 'AddMembershipFeatures1798900000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // Chat AI: mỗi tài khoản một cuộc trò chuyện, xóa cuộc trò chuyện là xóa luôn tin nhắn
    await queryRunner.query(`
      CREATE TABLE "ai_chats" (
        "id" SERIAL PRIMARY KEY,
        "userId" integer NOT NULL,
        "startedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "UQ_ai_chats_userId" UNIQUE ("userId"),
        CONSTRAINT "FK_ai_chats_userId" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE
      )
    `);
    await queryRunner.query(
      `CREATE INDEX "IDX_ai_chats_startedAt" ON "ai_chats" ("startedAt")`,
    );
    await queryRunner.query(`
      CREATE TABLE "ai_chat_messages" (
        "id" SERIAL PRIMARY KEY,
        "chatId" integer NOT NULL,
        "role" character varying(10) NOT NULL,
        "content" text NOT NULL,
        "suggestions" jsonb NOT NULL DEFAULT '[]',
        "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "CHK_ai_chat_messages_role" CHECK ("role" IN ('user', 'assistant')),
        CONSTRAINT "FK_ai_chat_messages_chatId" FOREIGN KEY ("chatId") REFERENCES "ai_chats"("id") ON DELETE CASCADE
      )
    `);
    await queryRunner.query(
      `CREATE INDEX "IDX_ai_chat_messages_chatId_id" ON "ai_chat_messages" ("chatId", "id")`,
    );

    // Lịch sử điểm; số dư có trước đó được ghi thành một dòng đầu kỳ
    await queryRunner.query(
      `CREATE TYPE "point_transactions_type_enum" AS ENUM('OPENING', 'EARNED', 'USED', 'RETURNED', 'REVOKED')`,
    );
    await queryRunner.query(`
      CREATE TABLE "point_transactions" (
        "id" SERIAL PRIMARY KEY,
        "userId" integer NOT NULL,
        "bookingId" integer,
        "type" "point_transactions_type_enum" NOT NULL,
        "amount" integer NOT NULL,
        "balanceAfter" integer NOT NULL,
        "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "CHK_point_transactions_balance" CHECK ("balanceAfter" >= 0),
        CONSTRAINT "FK_point_transactions_userId" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_point_transactions_bookingId" FOREIGN KEY ("bookingId") REFERENCES "bookings"("id") ON DELETE SET NULL
      )
    `);
    await queryRunner.query(
      `CREATE INDEX "IDX_point_transactions_userId_id" ON "point_transactions" ("userId", "id")`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_point_transactions_bookingId" ON "point_transactions" ("bookingId")`,
    );
    await queryRunner.query(`
      INSERT INTO "point_transactions" ("userId", "type", "amount", "balanceAfter")
      SELECT "id", 'OPENING', "loyaltyPoints", "loyaltyPoints" FROM "users" WHERE "loyaltyPoints" > 0
    `);

    // Mức tích điểm khác nhau theo hạng nên phải nhớ số điểm đã cộng để thu lại đúng khi hoàn tiền
    await queryRunner.query(
      `ALTER TABLE "bookings" ADD "pointsEarned" integer NOT NULL DEFAULT 0, ADD "remindedFor" TIMESTAMP WITH TIME ZONE`,
    );
    await queryRunner.query(`
      UPDATE "bookings" SET "pointsEarned" = FLOOR("totalAmount" * 0.1)
      WHERE "status" = 'PAID' AND "userId" IS NOT NULL AND "guestEmail" IS NULL
    `);
    // Đơn đã có trước tính năng này không nhắc, tránh gửi hàng loạt email tới tài khoản mẫu
    await queryRunner.query(`
      UPDATE "bookings" b SET "remindedFor" = s."publicStartTime"
      FROM "showtimes" s
      WHERE s."id" = b."showtimeId" AND b."status" = 'PAID' AND s."publicStartTime" > now()
    `);

    // Mã riêng của một khách; mỗi năm một mã sinh nhật
    await queryRunner.query(
      `ALTER TABLE "promotions" ADD "ownerUserId" integer, ADD "birthdayYear" integer`,
    );
    await queryRunner.query(
      `ALTER TABLE "promotions" ADD CONSTRAINT "FK_promotions_ownerUserId" FOREIGN KEY ("ownerUserId") REFERENCES "users"("id") ON DELETE CASCADE`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_promotions_owner_birthdayYear" ON "promotions" ("ownerUserId", "birthdayYear")`,
    );

    await queryRunner.query(`
      CREATE TABLE "movie_reviews" (
        "id" SERIAL PRIMARY KEY,
        "userId" integer NOT NULL,
        "movieId" integer NOT NULL,
        "rating" smallint NOT NULL,
        "comment" character varying(1000),
        "isHidden" boolean NOT NULL DEFAULT false,
        "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "CHK_movie_reviews_rating" CHECK ("rating" BETWEEN 1 AND 5),
        CONSTRAINT "UQ_movie_reviews_userId_movieId" UNIQUE ("userId", "movieId"),
        CONSTRAINT "FK_movie_reviews_userId" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_movie_reviews_movieId" FOREIGN KEY ("movieId") REFERENCES "movies"("id") ON DELETE CASCADE
      )
    `);
    await queryRunner.query(
      `CREATE INDEX "IDX_movie_reviews_movieId_isHidden" ON "movie_reviews" ("movieId", "isHidden")`,
    );

    await queryRunner.query(`
      CREATE TABLE "favorite_movies" (
        "userId" integer NOT NULL,
        "movieId" integer NOT NULL,
        "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "notifiedAt" TIMESTAMP WITH TIME ZONE,
        CONSTRAINT "PK_favorite_movies" PRIMARY KEY ("userId", "movieId"),
        CONSTRAINT "FK_favorite_movies_userId" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_favorite_movies_movieId" FOREIGN KEY ("movieId") REFERENCES "movies"("id") ON DELETE CASCADE
      )
    `);
    await queryRunner.query(
      `CREATE INDEX "IDX_favorite_movies_waiting" ON "favorite_movies" ("movieId") WHERE "notifiedAt" IS NULL`,
    );

    await queryRunner.query(
      `ALTER TABLE "users" ADD "googleId" character varying(64)`,
    );
    await queryRunner.query(
      `ALTER TABLE "users" ADD CONSTRAINT "UQ_users_googleId" UNIQUE ("googleId")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "users" DROP CONSTRAINT "UQ_users_googleId"`,
    );
    await queryRunner.query(`ALTER TABLE "users" DROP COLUMN "googleId"`);
    await queryRunner.query(`DROP TABLE "favorite_movies"`);
    await queryRunner.query(`DROP TABLE "movie_reviews"`);
    // Bản cũ không biết mã riêng nên phải tắt, nếu không ai cũng dùng được
    await queryRunner.query(
      `UPDATE "promotions" SET "isActive" = false WHERE "ownerUserId" IS NOT NULL`,
    );
    await queryRunner.query(`DROP INDEX "UQ_promotions_owner_birthdayYear"`);
    await queryRunner.query(
      `ALTER TABLE "promotions" DROP CONSTRAINT "FK_promotions_ownerUserId"`,
    );
    await queryRunner.query(
      `ALTER TABLE "promotions" DROP COLUMN "birthdayYear", DROP COLUMN "ownerUserId"`,
    );
    await queryRunner.query(
      `ALTER TABLE "bookings" DROP COLUMN "remindedFor", DROP COLUMN "pointsEarned"`,
    );
    await queryRunner.query(`DROP TABLE "point_transactions"`);
    await queryRunner.query(`DROP TYPE "point_transactions_type_enum"`);
    await queryRunner.query(`DROP TABLE "ai_chat_messages"`);
    await queryRunner.query(`DROP TABLE "ai_chats"`);
  }
}
