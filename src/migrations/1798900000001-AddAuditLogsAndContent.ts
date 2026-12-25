import { MigrationInterface, QueryRunner } from 'typeorm';

/** Nhật ký thao tác của quản lý, nhân viên; banner trang chủ và tin tức. */
export class AddAuditLogsAndContent1798900000001 implements MigrationInterface {
  name = 'AddAuditLogsAndContent1798900000001';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "audit_logs" (
        "id" SERIAL PRIMARY KEY,
        "actorId" integer,
        "actorName" character varying(120) NOT NULL,
        "actorRole" character varying(20) NOT NULL,
        "area" character varying(30) NOT NULL,
        "action" character varying(120) NOT NULL,
        "targetId" character varying(80),
        "details" jsonb NOT NULL DEFAULT '{}',
        "ipAddress" character varying(64),
        "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "FK_audit_logs_actorId" FOREIGN KEY ("actorId") REFERENCES "users"("id") ON DELETE SET NULL
      )
    `);
    await queryRunner.query(
      `CREATE INDEX "IDX_audit_logs_createdAt" ON "audit_logs" ("createdAt")`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_audit_logs_actorId_createdAt" ON "audit_logs" ("actorId", "createdAt")`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_audit_logs_area_createdAt" ON "audit_logs" ("area", "createdAt")`,
    );

    await queryRunner.query(`
      CREATE TABLE "banners" (
        "id" SERIAL PRIMARY KEY,
        "title" character varying(150) NOT NULL,
        "imageUrl" character varying(1000) NOT NULL,
        "linkUrl" character varying(500),
        "sortOrder" integer NOT NULL DEFAULT 0,
        "startDate" date,
        "endDate" date,
        "isActive" boolean NOT NULL DEFAULT true,
        "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "CHK_banners_dates" CHECK ("startDate" IS NULL OR "endDate" IS NULL OR "endDate" >= "startDate")
      )
    `);
    await queryRunner.query(`
      CREATE TABLE "news_posts" (
        "id" SERIAL PRIMARY KEY,
        "title" character varying(200) NOT NULL,
        "slug" character varying(220) NOT NULL,
        "summary" character varying(400) NOT NULL,
        "content" text NOT NULL,
        "coverUrl" character varying(1000),
        "isPublished" boolean NOT NULL DEFAULT false,
        "publishedAt" TIMESTAMP WITH TIME ZONE,
        "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "UQ_news_posts_slug" UNIQUE ("slug"),
        CONSTRAINT "CHK_news_posts_published" CHECK (NOT "isPublished" OR "publishedAt" IS NOT NULL)
      )
    `);
    await queryRunner.query(
      `CREATE INDEX "IDX_news_posts_isPublished_publishedAt" ON "news_posts" ("isPublished", "publishedAt")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "news_posts"`);
    await queryRunner.query(`DROP TABLE "banners"`);
    await queryRunner.query(`DROP TABLE "audit_logs"`);
  }
}
