import { MigrationInterface, QueryRunner } from 'typeorm';

export class InitialPostgresSchema1797502438880 implements MigrationInterface {
  name = 'InitialPostgresSchema1797502438880';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TYPE "public"."promotions_discounttype_enum" AS ENUM('PERCENTAGE', 'FIXED_AMOUNT')`,
    );
    await queryRunner.query(
      `CREATE TABLE "promotions" ("id" SERIAL NOT NULL, "code" character varying NOT NULL, "description" character varying, "discountType" "public"."promotions_discounttype_enum" NOT NULL, "discountValue" integer NOT NULL, "movieId" integer, "startDate" date NOT NULL, "endDate" date NOT NULL, "maxUsage" integer, "usedCount" integer NOT NULL DEFAULT '0', "isActive" boolean NOT NULL DEFAULT true, CONSTRAINT "UQ_8ab10e580f70c3d2e2e4b31ebf2" UNIQUE ("code"), CONSTRAINT "PK_380cecbbe3ac11f0e5a7c452c34" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_e6a8a4e59cdb7f6beacdc7145a" ON "promotions" ("movieId") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_0053d2223a8bb9dc5704417f1a" ON "promotions" ("isActive") `,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."movies_status_enum" AS ENUM('NOW_SHOWING', 'COMING_SOON', 'STOPPED')`,
    );
    await queryRunner.query(
      `CREATE TABLE "movies" ("id" SERIAL NOT NULL, "title" character varying NOT NULL, "genre" character varying NOT NULL, "durationMinutes" integer NOT NULL, "director" character varying, "cast" character varying, "releaseDate" date, "screeningEndDate" date, "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "description" text, "language" character varying, "ageLimit" integer, "posterUrl" character varying, "trailerUrl" character varying, "status" "public"."movies_status_enum" NOT NULL, CONSTRAINT "PK_c5b2c134e871bfd1c2fe7cc3705" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_ba994db411f25b7c6a17771681" ON "movies" ("genre") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_1e96dd023434586b22c3c1d1cd" ON "movies" ("releaseDate") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_3f13ae7758853c8e398278ee14" ON "movies" ("status") `,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."cinemas_status_enum" AS ENUM('ACTIVE', 'MAINTENANCE', 'INACTIVE')`,
    );
    await queryRunner.query(
      `CREATE TABLE "cinemas" ("id" SERIAL NOT NULL, "name" character varying NOT NULL, "address" character varying NOT NULL, "phone" character varying, "status" "public"."cinemas_status_enum" NOT NULL, "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "email" character varying, CONSTRAINT "PK_5c49a5f87710ce93fad49d72320" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_549e46ac51e9461f0fa59071a6" ON "cinemas" ("status") `,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."seat_holds_status_enum" AS ENUM('HOLDING', 'RELEASED', 'CONFIRMED')`,
    );
    await queryRunner.query(
      `CREATE TABLE "seat_holds" ("id" SERIAL NOT NULL, "bookingId" integer, "showtimeId" integer NOT NULL, "seatId" integer NOT NULL, "userId" integer NOT NULL, "heldAt" TIMESTAMP WITH TIME ZONE NOT NULL, "expiredAt" TIMESTAMP WITH TIME ZONE NOT NULL, "status" "public"."seat_holds_status_enum" NOT NULL DEFAULT 'HOLDING', CONSTRAINT "UQ_03e7d3855abca0628cc0670314b" UNIQUE ("showtimeId", "seatId"), CONSTRAINT "PK_5b8bce6f92f229102b485b05f51" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_babdd26a226d6925d5490361d2" ON "seat_holds" ("bookingId") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_863ade2ee411e1365c2e61130f" ON "seat_holds" ("showtimeId") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_9f4fab60a829642e031439977f" ON "seat_holds" ("seatId") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_b99fb3057e0350caa5ecb36992" ON "seat_holds" ("userId") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_91c31417c3b2092adf0c9fc488" ON "seat_holds" ("status") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_9219c88d54e11c335b124ba460" ON "seat_holds" ("showtimeId", "status") `,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."ticket_prices_roomtype_enum" AS ENUM('STANDARD', 'COUPLE', 'VIP', 'IMAX')`,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."ticket_prices_daytype_enum" AS ENUM('WEEKDAY', 'WEEKEND')`,
    );
    await queryRunner.query(
      `CREATE TABLE "ticket_prices" ("id" SERIAL NOT NULL, "roomType" "public"."ticket_prices_roomtype_enum" NOT NULL, "dayType" "public"."ticket_prices_daytype_enum" NOT NULL, "price" integer NOT NULL, CONSTRAINT "UQ_94d7383720f71d920c54764e00d" UNIQUE ("roomType", "dayType"), CONSTRAINT "PK_a77beda837474792ca1309973c8" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."tickets_status_enum" AS ENUM('ACTIVE', 'CANCELLED', 'USED')`,
    );
    await queryRunner.query(
      `CREATE TABLE "tickets" ("id" SERIAL NOT NULL, "bookingId" integer NOT NULL, "seatId" integer NOT NULL, "ticketPriceId" integer NOT NULL, "showtimeId" integer NOT NULL, "qrCode" character varying, "price" integer NOT NULL, "isCheckedIn" boolean NOT NULL DEFAULT false, "checkedInAt" TIMESTAMP WITH TIME ZONE, "status" "public"."tickets_status_enum" NOT NULL DEFAULT 'ACTIVE', "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "UQ_80897fcb38122159f80dbda3925" UNIQUE ("showtimeId", "seatId"), CONSTRAINT "PK_343bc942ae261cf7a1377f48fd0" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_245de798229ec6e66bb9312f28" ON "tickets" ("bookingId") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_3cfe6e735797672de20d16630b" ON "tickets" ("seatId") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_65f9d24e18c0f0645a18df51d5" ON "tickets" ("ticketPriceId") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_edfbe3c4fc9c0f692bce6b7f4d" ON "tickets" ("showtimeId") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_fededfa934cf8d7214adfa6c82" ON "tickets" ("qrCode") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_12b901b34113688b4786368510" ON "tickets" ("status") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_2e22f9e82fb53bdd6105e825f1" ON "tickets" ("showtimeId", "status") `,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."seats_status_enum" AS ENUM('EMPTY', 'MAINTENANCE')`,
    );
    await queryRunner.query(
      `CREATE TABLE "seats" ("id" SERIAL NOT NULL, "roomId" integer NOT NULL, "row" character varying NOT NULL, "number" integer NOT NULL, "label" character varying, "status" "public"."seats_status_enum" NOT NULL DEFAULT 'EMPTY', CONSTRAINT "UQ_e50501b0f9c35c9b529eaa8b7bd" UNIQUE ("roomId", "row", "number"), CONSTRAINT "PK_3fbc74bb4638600c506dcb777a7" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_4c7d243b7be68bf0992d22b94f" ON "seats" ("roomId") `,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."rooms_roomtype_enum" AS ENUM('STANDARD', 'COUPLE', 'VIP', 'IMAX')`,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."rooms_status_enum" AS ENUM('ACTIVE', 'MAINTENANCE', 'INACTIVE')`,
    );
    await queryRunner.query(
      `CREATE TABLE "rooms" ("id" SERIAL NOT NULL, "cinemaId" integer NOT NULL, "name" character varying NOT NULL, "totalSeats" integer NOT NULL, "rows" integer NOT NULL DEFAULT '0', "columns" integer NOT NULL DEFAULT '0', "isCouple" boolean NOT NULL DEFAULT false, "roomType" "public"."rooms_roomtype_enum" NOT NULL, "status" "public"."rooms_status_enum" NOT NULL, "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "PK_0368a2d7c215f2d0458a54933f2" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_dd1f391d9d7626a3eaef948304" ON "rooms" ("cinemaId") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_ffd12d5e703ed4027ebd41df44" ON "rooms" ("status") `,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."showtimes_format_enum" AS ENUM('FORMAT_2D', 'FORMAT_3D', 'IMAX')`,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."showtimes_status_enum" AS ENUM('SCHEDULED', 'ACTIVE', 'COMPLETED', 'CANCELLED')`,
    );
    await queryRunner.query(
      `CREATE TABLE "showtimes" ("id" SERIAL NOT NULL, "movieId" integer NOT NULL, "roomId" integer NOT NULL, "publicStartTime" TIMESTAMP WITH TIME ZONE NOT NULL, "movieStartTime" TIMESTAMP WITH TIME ZONE NOT NULL, "movieEndTime" TIMESTAMP WITH TIME ZONE NOT NULL, "roomReleaseTime" TIMESTAMP WITH TIME ZONE NOT NULL, "preShowMinutes" integer NOT NULL, "postMovieBufferMinutes" integer NOT NULL DEFAULT '15', "format" "public"."showtimes_format_enum" NOT NULL, "status" "public"."showtimes_status_enum" NOT NULL, "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "UQ_4d08956dbe539d8c61f4b4d64f2" UNIQUE ("roomId", "publicStartTime"), CONSTRAINT "PK_2d979092e692ec1a7b505893ee2" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_ebc9c31bc3ceabbf19ce4f1bd4" ON "showtimes" ("movieId") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_fa3b2c11e60e8e9e0b0d5e1a49" ON "showtimes" ("roomId") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_49e938b63c69a47fea41012809" ON "showtimes" ("publicStartTime") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_ebcae680e29ecf3c6f6d47d58a" ON "showtimes" ("status") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_6bcb4e2331636928313cf6b524" ON "showtimes" ("roomId", "status") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_d4a7023e206b56ddcafadf5eb5" ON "showtimes" ("movieId", "publicStartTime") `,
    );
    await queryRunner.query(
      `CREATE TABLE "concession_products" ("id" SERIAL NOT NULL, "name" character varying NOT NULL, "price" integer NOT NULL, "stockQuantity" integer NOT NULL DEFAULT '0', CONSTRAINT "PK_cf4f5303709cf53d537789ba012" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE TABLE "booking_concessions" ("id" SERIAL NOT NULL, "bookingId" integer NOT NULL, "productId" integer NOT NULL, "quantity" integer NOT NULL, "unitPrice" integer NOT NULL, "subtotal" integer NOT NULL, CONSTRAINT "PK_9e87141f2306a070aeec543ba20" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_6ba7fa263df8c32282b7990b1c" ON "booking_concessions" ("bookingId") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_58bdb56be032d60a8eace7bf3c" ON "booking_concessions" ("productId") `,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."payments_method_enum" AS ENUM('CASH', 'MOMO', 'VNPAY', 'PAYPAL')`,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."payments_channel_enum" AS ENUM('ONLINE', 'COUNTER')`,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."payments_status_enum" AS ENUM('PENDING', 'PENDING_PAYMENT', 'SUCCESS', 'FAILED')`,
    );
    await queryRunner.query(
      `CREATE TABLE "payments" ("id" SERIAL NOT NULL, "bookingId" integer NOT NULL, "method" "public"."payments_method_enum" NOT NULL, "channel" "public"."payments_channel_enum" NOT NULL DEFAULT 'ONLINE', "amount" integer NOT NULL, "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "transactionCode" character varying, "status" "public"."payments_status_enum" NOT NULL DEFAULT 'PENDING', "paymentDate" TIMESTAMP WITH TIME ZONE, "payUrl" character varying(2048), "gatewayOrderId" character varying, CONSTRAINT "UQ_1ead3dc5d71db0ea822706e389d" UNIQUE ("bookingId"), CONSTRAINT "REL_1ead3dc5d71db0ea822706e389" UNIQUE ("bookingId"), CONSTRAINT "PK_197ab7af18c93fbb0c9b28b4a59" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_76d31bcc0845613d4e9b48fb69" ON "payments" ("transactionCode") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_32b41cdb985a296213e9a928b5" ON "payments" ("status") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_cd19dcf01dffc25c7a84acbb40" ON "payments" ("gatewayOrderId") `,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."bookings_status_enum" AS ENUM('PENDING', 'PAID', 'CANCELLED', 'EXPIRED')`,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."bookings_source_enum" AS ENUM('ONLINE', 'OFFLINE')`,
    );
    await queryRunner.query(
      `CREATE TABLE "bookings" ("id" SERIAL NOT NULL, "userId" integer, "staffId" integer, "showtimeId" integer NOT NULL, "promotionId" integer, "bookingCode" character varying NOT NULL, "totalAmount" integer NOT NULL, "discountAmount" integer NOT NULL DEFAULT '0', "pointsUsed" integer NOT NULL DEFAULT '0', "status" "public"."bookings_status_enum" NOT NULL DEFAULT 'PENDING', "source" "public"."bookings_source_enum" NOT NULL, "expiredAt" TIMESTAMP WITH TIME ZONE, "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "UQ_4518ea74b559982127da726e896" UNIQUE ("bookingCode"), CONSTRAINT "PK_bee6805982cc1e248e94ce94957" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_38a69a58a323647f2e75eb994d" ON "bookings" ("userId") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_c3e05cfa3bde93838eb7556532" ON "bookings" ("staffId") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_db21ba52455b1fd8d99f7a2534" ON "bookings" ("showtimeId") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_74c7e639a51f8ebeb224edc996" ON "bookings" ("promotionId") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_48b267d894e32a25ebde4b207a" ON "bookings" ("status") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_9e6c6f77fef0901245aa9532e1" ON "bookings" ("createdAt") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_cbb0f8ffc39cb9967b3f2ff945" ON "bookings" ("status", "expiredAt") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_f55f78d1f0c2c7b37ff9f5f0fd" ON "bookings" ("showtimeId", "status") `,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."notifications_type_enum" AS ENUM('TICKET_CONFIRM', 'PROMOTION', 'SHOWTIME_REMINDER', 'STOCK_ALERT', 'SYSTEM', 'ACCOUNT', 'PAYMENT_FAILED')`,
    );
    await queryRunner.query(
      `CREATE TABLE "notifications" ("id" SERIAL NOT NULL, "userId" integer NOT NULL, "subject" character varying NOT NULL, "content" text NOT NULL, "type" "public"."notifications_type_enum" NOT NULL, "link" character varying, "isSent" boolean NOT NULL DEFAULT false, "sentAt" TIMESTAMP WITH TIME ZONE, "isRead" boolean NOT NULL DEFAULT false, "readAt" TIMESTAMP WITH TIME ZONE, "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "PK_6a72c3c0f683f6462415e653c3a" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_692a909ee0fa9383e7859f9b40" ON "notifications" ("userId") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_831a5a06f879fb0bebf8965871" ON "notifications" ("createdAt") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_5340fc241f57310d243e5ab20b" ON "notifications" ("userId", "isRead") `,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."users_role_enum" AS ENUM('ADMIN', 'STAFF', 'CUSTOMER')`,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."users_status_enum" AS ENUM('ACTIVE', 'BLOCKED')`,
    );
    await queryRunner.query(
      `CREATE TABLE "users" ("id" SERIAL NOT NULL, "fullName" character varying NOT NULL, "dateOfBirth" date, "gender" character varying, "phone" character varying, "email" character varying NOT NULL, "password" character varying NOT NULL, "role" "public"."users_role_enum" NOT NULL, "status" "public"."users_status_enum" NOT NULL DEFAULT 'ACTIVE', "loyaltyPoints" integer NOT NULL DEFAULT '0', "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "tokenVersion" integer NOT NULL DEFAULT '0', CONSTRAINT "UQ_97672ac88f789774dd47f7c8be3" UNIQUE ("email"), CONSTRAINT "PK_a3ffb1c0c8416b9fc6f907b7433" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_a000cca60bcf04454e72769949" ON "users" ("phone") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_ace513fa30d485cfd25c11a9e4" ON "users" ("role") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_3676155292d72c67cd4e090514" ON "users" ("status") `,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."room_type_configs_roomtype_enum" AS ENUM('STANDARD', 'COUPLE', 'VIP', 'IMAX')`,
    );
    await queryRunner.query(
      `CREATE TABLE "room_type_configs" ("id" SERIAL NOT NULL, "roomType" "public"."room_type_configs_roomtype_enum" NOT NULL, "rows" integer NOT NULL, "columns" integer NOT NULL, "totalSeats" integer NOT NULL, "isCouple" boolean NOT NULL DEFAULT false, "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "UQ_7def78e48f795a91fa5cea46132" UNIQUE ("roomType"), CONSTRAINT "PK_54c4cd6540753f5a38fb13d807d" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `ALTER TABLE "promotions" ADD CONSTRAINT "FK_e6a8a4e59cdb7f6beacdc7145a3" FOREIGN KEY ("movieId") REFERENCES "movies"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "seat_holds" ADD CONSTRAINT "FK_babdd26a226d6925d5490361d29" FOREIGN KEY ("bookingId") REFERENCES "bookings"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "seat_holds" ADD CONSTRAINT "FK_863ade2ee411e1365c2e61130fb" FOREIGN KEY ("showtimeId") REFERENCES "showtimes"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "seat_holds" ADD CONSTRAINT "FK_9f4fab60a829642e031439977f7" FOREIGN KEY ("seatId") REFERENCES "seats"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "seat_holds" ADD CONSTRAINT "FK_b99fb3057e0350caa5ecb36992f" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "tickets" ADD CONSTRAINT "FK_245de798229ec6e66bb9312f284" FOREIGN KEY ("bookingId") REFERENCES "bookings"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "tickets" ADD CONSTRAINT "FK_3cfe6e735797672de20d16630bb" FOREIGN KEY ("seatId") REFERENCES "seats"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "tickets" ADD CONSTRAINT "FK_65f9d24e18c0f0645a18df51d51" FOREIGN KEY ("ticketPriceId") REFERENCES "ticket_prices"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "tickets" ADD CONSTRAINT "FK_edfbe3c4fc9c0f692bce6b7f4d5" FOREIGN KEY ("showtimeId") REFERENCES "showtimes"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "seats" ADD CONSTRAINT "FK_4c7d243b7be68bf0992d22b94f4" FOREIGN KEY ("roomId") REFERENCES "rooms"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "rooms" ADD CONSTRAINT "FK_dd1f391d9d7626a3eaef9483041" FOREIGN KEY ("cinemaId") REFERENCES "cinemas"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "showtimes" ADD CONSTRAINT "FK_ebc9c31bc3ceabbf19ce4f1bd4e" FOREIGN KEY ("movieId") REFERENCES "movies"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "showtimes" ADD CONSTRAINT "FK_fa3b2c11e60e8e9e0b0d5e1a493" FOREIGN KEY ("roomId") REFERENCES "rooms"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "booking_concessions" ADD CONSTRAINT "FK_6ba7fa263df8c32282b7990b1ca" FOREIGN KEY ("bookingId") REFERENCES "bookings"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "booking_concessions" ADD CONSTRAINT "FK_58bdb56be032d60a8eace7bf3c6" FOREIGN KEY ("productId") REFERENCES "concession_products"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "payments" ADD CONSTRAINT "FK_1ead3dc5d71db0ea822706e389d" FOREIGN KEY ("bookingId") REFERENCES "bookings"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "bookings" ADD CONSTRAINT "FK_38a69a58a323647f2e75eb994de" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "bookings" ADD CONSTRAINT "FK_c3e05cfa3bde93838eb75565326" FOREIGN KEY ("staffId") REFERENCES "users"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "bookings" ADD CONSTRAINT "FK_db21ba52455b1fd8d99f7a25343" FOREIGN KEY ("showtimeId") REFERENCES "showtimes"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "bookings" ADD CONSTRAINT "FK_74c7e639a51f8ebeb224edc9965" FOREIGN KEY ("promotionId") REFERENCES "promotions"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "notifications" ADD CONSTRAINT "FK_692a909ee0fa9383e7859f9b406" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "notifications" DROP CONSTRAINT "FK_692a909ee0fa9383e7859f9b406"`,
    );
    await queryRunner.query(
      `ALTER TABLE "bookings" DROP CONSTRAINT "FK_74c7e639a51f8ebeb224edc9965"`,
    );
    await queryRunner.query(
      `ALTER TABLE "bookings" DROP CONSTRAINT "FK_db21ba52455b1fd8d99f7a25343"`,
    );
    await queryRunner.query(
      `ALTER TABLE "bookings" DROP CONSTRAINT "FK_c3e05cfa3bde93838eb75565326"`,
    );
    await queryRunner.query(
      `ALTER TABLE "bookings" DROP CONSTRAINT "FK_38a69a58a323647f2e75eb994de"`,
    );
    await queryRunner.query(
      `ALTER TABLE "payments" DROP CONSTRAINT "FK_1ead3dc5d71db0ea822706e389d"`,
    );
    await queryRunner.query(
      `ALTER TABLE "booking_concessions" DROP CONSTRAINT "FK_58bdb56be032d60a8eace7bf3c6"`,
    );
    await queryRunner.query(
      `ALTER TABLE "booking_concessions" DROP CONSTRAINT "FK_6ba7fa263df8c32282b7990b1ca"`,
    );
    await queryRunner.query(
      `ALTER TABLE "showtimes" DROP CONSTRAINT "FK_fa3b2c11e60e8e9e0b0d5e1a493"`,
    );
    await queryRunner.query(
      `ALTER TABLE "showtimes" DROP CONSTRAINT "FK_ebc9c31bc3ceabbf19ce4f1bd4e"`,
    );
    await queryRunner.query(
      `ALTER TABLE "rooms" DROP CONSTRAINT "FK_dd1f391d9d7626a3eaef9483041"`,
    );
    await queryRunner.query(
      `ALTER TABLE "seats" DROP CONSTRAINT "FK_4c7d243b7be68bf0992d22b94f4"`,
    );
    await queryRunner.query(
      `ALTER TABLE "tickets" DROP CONSTRAINT "FK_edfbe3c4fc9c0f692bce6b7f4d5"`,
    );
    await queryRunner.query(
      `ALTER TABLE "tickets" DROP CONSTRAINT "FK_65f9d24e18c0f0645a18df51d51"`,
    );
    await queryRunner.query(
      `ALTER TABLE "tickets" DROP CONSTRAINT "FK_3cfe6e735797672de20d16630bb"`,
    );
    await queryRunner.query(
      `ALTER TABLE "tickets" DROP CONSTRAINT "FK_245de798229ec6e66bb9312f284"`,
    );
    await queryRunner.query(
      `ALTER TABLE "seat_holds" DROP CONSTRAINT "FK_b99fb3057e0350caa5ecb36992f"`,
    );
    await queryRunner.query(
      `ALTER TABLE "seat_holds" DROP CONSTRAINT "FK_9f4fab60a829642e031439977f7"`,
    );
    await queryRunner.query(
      `ALTER TABLE "seat_holds" DROP CONSTRAINT "FK_863ade2ee411e1365c2e61130fb"`,
    );
    await queryRunner.query(
      `ALTER TABLE "seat_holds" DROP CONSTRAINT "FK_babdd26a226d6925d5490361d29"`,
    );
    await queryRunner.query(
      `ALTER TABLE "promotions" DROP CONSTRAINT "FK_e6a8a4e59cdb7f6beacdc7145a3"`,
    );
    await queryRunner.query(`DROP TABLE "room_type_configs"`);
    await queryRunner.query(
      `DROP TYPE "public"."room_type_configs_roomtype_enum"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_3676155292d72c67cd4e090514"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_ace513fa30d485cfd25c11a9e4"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_a000cca60bcf04454e72769949"`,
    );
    await queryRunner.query(`DROP TABLE "users"`);
    await queryRunner.query(`DROP TYPE "public"."users_status_enum"`);
    await queryRunner.query(`DROP TYPE "public"."users_role_enum"`);
    await queryRunner.query(
      `DROP INDEX "public"."IDX_5340fc241f57310d243e5ab20b"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_831a5a06f879fb0bebf8965871"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_692a909ee0fa9383e7859f9b40"`,
    );
    await queryRunner.query(`DROP TABLE "notifications"`);
    await queryRunner.query(`DROP TYPE "public"."notifications_type_enum"`);
    await queryRunner.query(
      `DROP INDEX "public"."IDX_f55f78d1f0c2c7b37ff9f5f0fd"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_cbb0f8ffc39cb9967b3f2ff945"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_9e6c6f77fef0901245aa9532e1"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_48b267d894e32a25ebde4b207a"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_74c7e639a51f8ebeb224edc996"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_db21ba52455b1fd8d99f7a2534"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_c3e05cfa3bde93838eb7556532"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_38a69a58a323647f2e75eb994d"`,
    );
    await queryRunner.query(`DROP TABLE "bookings"`);
    await queryRunner.query(`DROP TYPE "public"."bookings_source_enum"`);
    await queryRunner.query(`DROP TYPE "public"."bookings_status_enum"`);
    await queryRunner.query(
      `DROP INDEX "public"."IDX_cd19dcf01dffc25c7a84acbb40"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_32b41cdb985a296213e9a928b5"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_76d31bcc0845613d4e9b48fb69"`,
    );
    await queryRunner.query(`DROP TABLE "payments"`);
    await queryRunner.query(`DROP TYPE "public"."payments_status_enum"`);
    await queryRunner.query(`DROP TYPE "public"."payments_channel_enum"`);
    await queryRunner.query(`DROP TYPE "public"."payments_method_enum"`);
    await queryRunner.query(
      `DROP INDEX "public"."IDX_58bdb56be032d60a8eace7bf3c"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_6ba7fa263df8c32282b7990b1c"`,
    );
    await queryRunner.query(`DROP TABLE "booking_concessions"`);
    await queryRunner.query(`DROP TABLE "concession_products"`);
    await queryRunner.query(
      `DROP INDEX "public"."IDX_d4a7023e206b56ddcafadf5eb5"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_6bcb4e2331636928313cf6b524"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_ebcae680e29ecf3c6f6d47d58a"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_49e938b63c69a47fea41012809"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_fa3b2c11e60e8e9e0b0d5e1a49"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_ebc9c31bc3ceabbf19ce4f1bd4"`,
    );
    await queryRunner.query(`DROP TABLE "showtimes"`);
    await queryRunner.query(`DROP TYPE "public"."showtimes_status_enum"`);
    await queryRunner.query(`DROP TYPE "public"."showtimes_format_enum"`);
    await queryRunner.query(
      `DROP INDEX "public"."IDX_ffd12d5e703ed4027ebd41df44"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_dd1f391d9d7626a3eaef948304"`,
    );
    await queryRunner.query(`DROP TABLE "rooms"`);
    await queryRunner.query(`DROP TYPE "public"."rooms_status_enum"`);
    await queryRunner.query(`DROP TYPE "public"."rooms_roomtype_enum"`);
    await queryRunner.query(
      `DROP INDEX "public"."IDX_4c7d243b7be68bf0992d22b94f"`,
    );
    await queryRunner.query(`DROP TABLE "seats"`);
    await queryRunner.query(`DROP TYPE "public"."seats_status_enum"`);
    await queryRunner.query(
      `DROP INDEX "public"."IDX_2e22f9e82fb53bdd6105e825f1"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_12b901b34113688b4786368510"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_fededfa934cf8d7214adfa6c82"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_edfbe3c4fc9c0f692bce6b7f4d"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_65f9d24e18c0f0645a18df51d5"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_3cfe6e735797672de20d16630b"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_245de798229ec6e66bb9312f28"`,
    );
    await queryRunner.query(`DROP TABLE "tickets"`);
    await queryRunner.query(`DROP TYPE "public"."tickets_status_enum"`);
    await queryRunner.query(`DROP TABLE "ticket_prices"`);
    await queryRunner.query(`DROP TYPE "public"."ticket_prices_daytype_enum"`);
    await queryRunner.query(`DROP TYPE "public"."ticket_prices_roomtype_enum"`);
    await queryRunner.query(
      `DROP INDEX "public"."IDX_9219c88d54e11c335b124ba460"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_91c31417c3b2092adf0c9fc488"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_b99fb3057e0350caa5ecb36992"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_9f4fab60a829642e031439977f"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_863ade2ee411e1365c2e61130f"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_babdd26a226d6925d5490361d2"`,
    );
    await queryRunner.query(`DROP TABLE "seat_holds"`);
    await queryRunner.query(`DROP TYPE "public"."seat_holds_status_enum"`);
    await queryRunner.query(
      `DROP INDEX "public"."IDX_549e46ac51e9461f0fa59071a6"`,
    );
    await queryRunner.query(`DROP TABLE "cinemas"`);
    await queryRunner.query(`DROP TYPE "public"."cinemas_status_enum"`);
    await queryRunner.query(
      `DROP INDEX "public"."IDX_3f13ae7758853c8e398278ee14"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_1e96dd023434586b22c3c1d1cd"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_ba994db411f25b7c6a17771681"`,
    );
    await queryRunner.query(`DROP TABLE "movies"`);
    await queryRunner.query(`DROP TYPE "public"."movies_status_enum"`);
    await queryRunner.query(
      `DROP INDEX "public"."IDX_0053d2223a8bb9dc5704417f1a"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_e6a8a4e59cdb7f6beacdc7145a"`,
    );
    await queryRunner.query(`DROP TABLE "promotions"`);
    await queryRunner.query(
      `DROP TYPE "public"."promotions_discounttype_enum"`,
    );
  }
}
