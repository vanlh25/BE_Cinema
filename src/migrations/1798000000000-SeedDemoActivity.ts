import * as bcrypt from 'bcrypt';
import { MigrationInterface, QueryRunner } from 'typeorm';

const BCRYPT_ROUNDS = 10;
const SEED_PASSWORD_PLAIN = '123456';
const TARGET_CUSTOMERS = 50;
const STAFF_PER_CINEMA = 2;
const HISTORY_DAYS = 180;
const HISTORY_SHOWS_PER_DAY = 6;
const HISTORY_BOOKING_COUNT = 2000;
const UPCOMING_DAYS = 14;
const UPCOMING_BOOKING_COUNT = 180;
// Bốn khung giờ cách nhau 3,5 tiếng để phim dài vẫn kịp dọn phòng
const UPCOMING_SLOTS = [
  [9, 0],
  [12, 30],
  [16, 0],
  [19, 30],
] as const;
const HISTORY_HOURS = [10, 13, 16, 19, 21];
const PRE_SHOW_MINUTES = 10;
const POST_BUFFER_MINUTES = 15;
const MINUTE_MS = 60_000;
const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;
const EARN_RATE = 0.1;
const MAX_POINT_DISCOUNT_RATE = 0.2;
const FIRST_BOOKING_SEQUENCE = 20001;
const INSERT_CHUNK_SIZE = 500;
// Mốc createdAt riêng để down() nhận ra đúng các suất chiếu do migration này tạo
const SHOWTIME_MARKER = '2026-01-01T00:00:00.123Z';

const FAMILY_NAMES = [
  'Nguyễn',
  'Trần',
  'Lê',
  'Phạm',
  'Huỳnh',
  'Võ',
  'Đặng',
  'Bùi',
  'Đỗ',
  'Ngô',
];
const GIVEN_NAMES = [
  'Gia Bảo',
  'Khánh Linh',
  'Minh Khôi',
  'Ngọc Anh',
  'Quốc Huy',
  'Thu Trang',
  'Đức Anh',
  'Phương Thảo',
  'Tuấn Kiệt',
  'Mỹ Duyên',
  'Hoàng Long',
  'Bảo Ngọc',
  'Nhật Nam',
  'Thanh Trúc',
  'Trung Hiếu',
  'Yến Nhi',
  'Anh Thư',
  'Hải Đăng',
  'Kim Ngân',
  'Văn Phúc',
  'Diễm My',
  'Công Thành',
  'Hà Vy',
  'Tiến Đạt',
  'Quỳnh Như',
  'Xuân Mai',
  'Đình Trọng',
  'Bích Phương',
  'Thành Lộc',
  'Tường Vi',
  'Chí Thanh',
  'Lan Hương',
];

interface IRoom {
  id: number;
  cinemaId: number;
  roomType: string;
}
interface IMovie {
  id: number;
  durationMinutes: number;
  releaseDate: string;
  endDate: string | null;
  status: string;
}
interface IShowtime {
  id: number;
  roomId: number;
  start: Date;
  isPast: boolean;
}
interface ICustomer {
  id: number;
  createdAt: Date;
  points: number;
}
type SqlValue = string | number | boolean | Date | null;

/** Bộ sinh số giả ngẫu nhiên có hạt giống cố định để mỗi lần nạp cho kết quả giống nhau. */
function createRandom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Ngày YYYY-MM-DD theo giờ Việt Nam, lệch so với hôm nay một số ngày. */
function vietnamDate(offsetDays: number): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh',
  }).format(new Date(Date.now() + offsetDays * DAY_MS));
}

function vietnamTime(date: string, hour: number, minute: number): Date {
  return new Date(
    `${date}T${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:00+07:00`,
  );
}

function isWeekend(date: Date): boolean {
  const day = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Ho_Chi_Minh',
    weekday: 'short',
  }).format(date);
  return day === 'Sat' || day === 'Sun';
}

/** Chèn nhiều dòng theo lô để không phải gửi hàng nghìn câu lệnh tới database ở xa. */
async function insertRows(
  queryRunner: QueryRunner,
  table: string,
  columns: string[],
  rows: SqlValue[][],
): Promise<number[]> {
  const ids: number[] = [];
  const columnList = columns.map((column) => `"${column}"`).join(', ');
  for (let start = 0; start < rows.length; start += INSERT_CHUNK_SIZE) {
    const chunk = rows.slice(start, start + INSERT_CHUNK_SIZE);
    const placeholders = chunk
      .map(
        (row, i) =>
          `(${row.map((_, j) => `$${i * columns.length + j + 1}`).join(', ')})`,
      )
      .join(', ');
    const inserted = (await queryRunner.query(
      `INSERT INTO "${table}" (${columnList}) VALUES ${placeholders} RETURNING id`,
      chunk.flat(),
    )) as Array<{ id: number }>;
    ids.push(...inserted.map((row) => row.id));
  }
  return ids;
}

/**
 * Dữ liệu vận hành mô phỏng để demo: khách hàng, nhân viên, 6 tháng đơn vé
 * và lịch chiếu 14 ngày tới. Chỉ thêm vào, không xóa dữ liệu đang có.
 */
export class SeedDemoActivity1798000000000 implements MigrationInterface {
  name = 'SeedDemoActivity1798000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const random = createRandom(1798);
    const pick = <T>(items: readonly T[]): T =>
      items[Math.floor(random() * items.length)];
    const now = Date.now();
    const passwordHash = await bcrypt.hash(SEED_PASSWORD_PLAIN, BCRYPT_ROUNDS);

    // Bước 1: Bổ sung khách hàng cho đủ số lượng mục tiêu
    const [{ count }] = (await queryRunner.query(
      `SELECT count(*)::int AS count FROM "users" WHERE "role" = 'CUSTOMER'`,
    )) as Array<{ count: number }>;
    let nameIndex = 0;
    const buildUser = (
      role: 'CUSTOMER' | 'STAFF',
      cinemaId: number | null,
    ): SqlValue[] => {
      const index = nameIndex++;
      const fullName = `${FAMILY_NAMES[(index * 3) % FAMILY_NAMES.length]} ${GIVEN_NAMES[index % GIVEN_NAMES.length]}`;
      const slug = fullName
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[đĐ]/g, 'd')
        .replace(/\s+/g, '')
        .toLowerCase();
      return [
        fullName,
        `${1985 + Math.floor(random() * 22)}-${String(1 + Math.floor(random() * 12)).padStart(2, '0')}-${String(1 + Math.floor(random() * 28)).padStart(2, '0')}`,
        random() < 0.5 ? 'MALE' : 'FEMALE',
        `09${String(31000000 + index * 7919).padStart(8, '0')}`,
        `${slug}.cinema${String(index + 1).padStart(2, '0')}@gmail.com`,
        passwordHash,
        role,
        'ACTIVE',
        0,
        new Date(now - (HISTORY_DAYS + Math.floor(random() * 150)) * DAY_MS),
        0,
        cinemaId,
      ];
    };
    const userColumns = [
      'fullName',
      'dateOfBirth',
      'gender',
      'phone',
      'email',
      'password',
      'role',
      'status',
      'loyaltyPoints',
      'createdAt',
      'tokenVersion',
      'cinemaId',
    ];
    const newCustomers = Array.from(
      { length: Math.max(0, TARGET_CUSTOMERS - count) },
      () => buildUser('CUSTOMER', null),
    );
    await insertRows(queryRunner, 'users', userColumns, newCustomers);

    // Bước 2: Mỗi rạp đang hoạt động có đủ nhân viên soát vé, bán tại quầy
    const staffing = (await queryRunner.query(
      `SELECT c."id", count(u."id")::int AS staff FROM "cinemas" c
       LEFT JOIN "users" u ON u."cinemaId" = c."id" AND u."role" = 'STAFF' AND u."status" = 'ACTIVE'
       WHERE c."status" = 'ACTIVE' GROUP BY c."id" ORDER BY c."id"`,
    )) as Array<{ id: number; staff: number }>;
    const newStaff = staffing.flatMap((cinema) =>
      Array.from({ length: Math.max(0, STAFF_PER_CINEMA - cinema.staff) }, () =>
        buildUser('STAFF', cinema.id),
      ),
    );
    await insertRows(queryRunner, 'users', userColumns, newStaff);

    const staffRows = (await queryRunner.query(
      `SELECT "id", "cinemaId" FROM "users" WHERE "role" = 'STAFF' AND "status" = 'ACTIVE' AND "cinemaId" IS NOT NULL`,
    )) as Array<{ id: number; cinemaId: number }>;
    const customers = (await queryRunner.query(
      `SELECT "id", "createdAt", "loyaltyPoints" AS points FROM "users" WHERE "role" = 'CUSTOMER' AND "status" = 'ACTIVE' ORDER BY "id"`,
    )) as ICustomer[];

    const rooms = (await queryRunner.query(
      `SELECT r."id", r."cinemaId", r."roomType" FROM "rooms" r JOIN "cinemas" c ON c."id" = r."cinemaId"
       WHERE r."status" = 'ACTIVE' AND c."status" = 'ACTIVE' ORDER BY r."id"`,
    )) as IRoom[];
    const movies = (await queryRunner.query(
      `SELECT "id", "durationMinutes", to_char("releaseDate", 'YYYY-MM-DD') AS "releaseDate",
              to_char("screeningEndDate", 'YYYY-MM-DD') AS "endDate", "status" FROM "movies" ORDER BY "releaseDate" DESC, "id"`,
    )) as IMovie[];
    if (rooms.length === 0 || movies.length === 0 || customers.length === 0)
      return;

    // Bước 3: Lập lịch chiếu, bỏ qua khung giờ trùng với suất đã có trong phòng
    const busy = (await queryRunner.query(
      `SELECT "roomId", "publicStartTime" AS start, "roomReleaseTime" AS release, "status" FROM "showtimes"`,
    )) as Array<{ roomId: number; start: Date; release: Date; status: string }>;
    const showtimeRows: SqlValue[][] = [];
    const planned: Array<Omit<IShowtime, 'id'>> = [];
    const addShowtime = (movie: IMovie, room: IRoom, start: Date): void => {
      const movieStart = new Date(
        start.getTime() + PRE_SHOW_MINUTES * MINUTE_MS,
      );
      const movieEnd = new Date(
        movieStart.getTime() + movie.durationMinutes * MINUTE_MS,
      );
      const release = new Date(
        movieEnd.getTime() + POST_BUFFER_MINUTES * MINUTE_MS,
      );
      const isTaken = busy.some(
        (slot) =>
          slot.roomId === room.id &&
          (slot.start.getTime() === start.getTime() ||
            (slot.status !== 'CANCELLED' &&
              start < slot.release &&
              slot.start < release)),
      );
      if (isTaken) return;
      const isPast = release.getTime() < now;
      const format =
        room.roomType === 'IMAX'
          ? 'IMAX'
          : room.roomType === 'VIP'
            ? 'FORMAT_3D'
            : 'FORMAT_2D';
      busy.push({ roomId: room.id, start, release, status: 'SCHEDULED' });
      planned.push({ roomId: room.id, start, isPast });
      showtimeRows.push([
        movie.id,
        room.id,
        start,
        movieStart,
        movieEnd,
        release,
        PRE_SHOW_MINUTES,
        POST_BUFFER_MINUTES,
        format,
        isPast ? 'COMPLETED' : 'SCHEDULED',
        SHOWTIME_MARKER,
        SHOWTIME_MARKER,
      ]);
    };

    for (let offset = -HISTORY_DAYS; offset <= -1; offset++) {
      const date = vietnamDate(offset);
      // Chỉ chiếu phim đã khởi chiếu tính đến ngày đó, ưu tiên phim mới
      const released = movies
        .filter((m) => m.releaseDate <= date && m.status !== 'COMING_SOON')
        .slice(0, 20);
      if (released.length === 0) continue;
      for (let i = 0; i < HISTORY_SHOWS_PER_DAY; i++) {
        addShowtime(
          pick(released),
          pick(rooms),
          vietnamTime(date, pick(HISTORY_HOURS), 0),
        );
      }
    }
    for (let offset = 0; offset < UPCOMING_DAYS; offset++) {
      const date = vietnamDate(offset);
      const playing = movies.filter(
        (m) =>
          m.status === 'NOW_SHOWING' &&
          m.releaseDate <= date &&
          (m.endDate === null || m.endDate >= date),
      );
      if (playing.length === 0) continue;
      rooms.forEach((room, roomIndex) => {
        UPCOMING_SLOTS.forEach(([hour, minute], slot) => {
          const start = vietnamTime(date, hour, minute);
          if (start.getTime() <= now + HOUR_MS) return;
          addShowtime(
            playing[(offset * 7 + roomIndex * 4 + slot) % playing.length],
            room,
            start,
          );
        });
      });
    }
    const showtimeIds = await insertRows(
      queryRunner,
      'showtimes',
      [
        'movieId',
        'roomId',
        'publicStartTime',
        'movieStartTime',
        'movieEndTime',
        'roomReleaseTime',
        'preShowMinutes',
        'postMovieBufferMinutes',
        'format',
        'status',
        'createdAt',
        'updatedAt',
      ],
      showtimeRows,
    );
    const showtimes: IShowtime[] = planned.map((s, i) => ({
      ...s,
      id: showtimeIds[i],
    }));

    // Bước 4: Nạp ghế, giá vé, bắp nước và các ghế đã có người giữ
    const seats = (await queryRunner.query(
      `SELECT "id", "roomId", "label" FROM "seats" WHERE "status" = 'EMPTY' ORDER BY "id"`,
    )) as Array<{ id: number; roomId: number; label: string }>;
    const seatsByRoom = new Map<number, typeof seats>();
    seats.forEach((seat) =>
      seatsByRoom.set(seat.roomId, [
        ...(seatsByRoom.get(seat.roomId) ?? []),
        seat,
      ]),
    );
    const prices = (await queryRunner.query(
      `SELECT "id", "roomType", "dayType", "price" FROM "ticket_prices"`,
    )) as Array<{
      id: number;
      roomType: string;
      dayType: string;
      price: number;
    }>;
    const products = (await queryRunner.query(
      `SELECT "id", "price" FROM "concession_products" WHERE "isActive" = true AND "stockQuantity" > 0 ORDER BY "id"`,
    )) as Array<{ id: number; price: number }>;
    const roomById = new Map(rooms.map((r) => [r.id, r]));
    const takenByShowtime = new Map<number, number>();

    // Bước 5: Sinh đơn vé kèm thanh toán, giữ ghế, vé QR và bắp nước
    interface IDraft {
      booking: SqlValue[];
      payment: SqlValue[];
      concession: SqlValue[] | null;
      holds: SqlValue[][];
      tickets: SqlValue[][];
    }
    const drafts: IDraft[] = [];
    let sequence = FIRST_BOOKING_SEQUENCE;
    const createBooking = (showtime: IShowtime): void => {
      const room = roomById.get(showtime.roomId);
      if (!room) return;
      const roomSeats = seatsByRoom.get(room.id) ?? [];
      const taken = takenByShowtime.get(showtime.id) ?? 0;
      const roll = random();
      const seatCount = roll < 0.25 ? 1 : roll < 0.8 ? 2 : roll < 0.92 ? 3 : 4;
      const chosen = roomSeats.slice(taken, taken + seatCount);
      if (chosen.length === 0) return;

      const createdAt = new Date(
        Math.min(showtime.start.getTime(), now) - (2 + random() * 70) * HOUR_MS,
      );
      const statusRoll = random();
      const status =
        statusRoll < 0.9 ? 'PAID' : statusRoll < 0.95 ? 'CANCELLED' : 'EXPIRED';
      const isPaid = status === 'PAID';
      const isCounter = showtime.isPast && isPaid && random() < 0.2;
      const staff = isCounter
        ? staffRows.filter((s) => s.cinemaId === room.cinemaId)
        : [];
      const staffId = staff.length > 0 ? pick(staff).id : null;
      const eligible = customers.filter((c) => c.createdAt < createdAt);
      const customer =
        (staffId && random() < 0.5) || eligible.length === 0
          ? null
          : pick(eligible);
      if (!customer && !staffId) return;

      const price = prices.find(
        (p) =>
          p.roomType === room.roomType &&
          p.dayType === (isWeekend(showtime.start) ? 'WEEKEND' : 'WEEKDAY'),
      );
      if (!price) return;
      const product =
        products.length > 0 && random() < 0.5 ? pick(products) : null;
      const quantity = product ? 1 + Math.floor(random() * 2) : 0;
      const subtotal =
        price.price * chosen.length + (product ? product.price * quantity : 0);
      const pointsUsed =
        isPaid && customer && customer.points > 10_000 && random() < 0.15
          ? Math.min(
              customer.points,
              Math.floor(subtotal * MAX_POINT_DISCOUNT_RATE),
            )
          : 0;
      const total = subtotal - pointsUsed;
      if (isPaid && customer)
        customer.points += Math.floor(total * EARN_RATE) - pointsUsed;

      const code = `BK2026${String(sequence++).padStart(5, '0')}`;
      const method = staffId
        ? 'CASH'
        : pick(['MOMO', 'MOMO', 'VNPAY', 'VNPAY', 'PAYPAL']);
      const isCheckedIn = isPaid && showtime.isPast && random() < 0.92;
      if (isPaid) takenByShowtime.set(showtime.id, taken + chosen.length);

      drafts.push({
        booking: [
          customer?.id ?? null,
          staffId,
          showtime.id,
          code,
          total,
          pointsUsed,
          pointsUsed,
          status,
          staffId ? 'OFFLINE' : 'ONLINE',
          status === 'EXPIRED'
            ? new Date(createdAt.getTime() + 15 * MINUTE_MS)
            : null,
          createdAt,
        ],
        payment: [
          method,
          staffId ? 'COUNTER' : 'ONLINE',
          total,
          createdAt,
          createdAt,
          isPaid ? `TXN-${code}` : null,
          isPaid ? 'SUCCESS' : 'FAILED',
          isPaid ? new Date(createdAt.getTime() + 90_000) : null,
          `${method}-${code}`,
        ],
        concession: product
          ? [product.id, quantity, product.price, product.price * quantity]
          : null,
        holds: isPaid
          ? chosen.map((seat) => [
              showtime.id,
              seat.id,
              customer?.id ?? staffId,
              createdAt,
              new Date(createdAt.getTime() + 15 * MINUTE_MS),
              'CONFIRMED',
            ])
          : [],
        tickets: isPaid
          ? chosen.map((seat) => [
              seat.id,
              price.id,
              showtime.id,
              `TKT-${code}-${seat.label}`,
              price.price,
              isCheckedIn,
              isCheckedIn
                ? new Date(showtime.start.getTime() - 15 * MINUTE_MS)
                : null,
              isCheckedIn
                ? (staffRows.find((s) => s.cinemaId === room.cinemaId)?.id ??
                  null)
                : null,
              isCheckedIn ? 'USED' : 'ACTIVE',
              createdAt,
            ])
          : [],
      });
    };

    // Suất đã có đơn từ trước được chừa ra để không đụng ghế đã bán
    const past = showtimes.filter((s) => s.isPast);
    const upcoming = showtimes.filter((s) => !s.isPast);
    const sortedPast = Array.from({ length: HISTORY_BOOKING_COUNT }, () =>
      pick(past),
    ).sort((a, b) => a.start.getTime() - b.start.getTime());
    sortedPast.forEach(createBooking);
    for (let i = 0; i < UPCOMING_BOOKING_COUNT && upcoming.length > 0; i++)
      createBooking(pick(upcoming.slice(0, 200)));

    const bookingIds = await insertRows(
      queryRunner,
      'bookings',
      [
        'userId',
        'staffId',
        'showtimeId',
        'bookingCode',
        'totalAmount',
        'discountAmount',
        'pointsUsed',
        'status',
        'source',
        'expiredAt',
        'createdAt',
      ],
      drafts.map((d) => d.booking),
    );
    await insertRows(
      queryRunner,
      'payments',
      [
        'bookingId',
        'method',
        'channel',
        'amount',
        'createdAt',
        'updatedAt',
        'transactionCode',
        'status',
        'paymentDate',
        'gatewayOrderId',
      ],
      drafts.map((d, i) => [bookingIds[i], ...d.payment]),
    );
    await insertRows(
      queryRunner,
      'booking_concessions',
      ['bookingId', 'productId', 'quantity', 'unitPrice', 'subtotal'],
      drafts.flatMap((d, i) =>
        d.concession ? [[bookingIds[i], ...d.concession]] : [],
      ),
    );
    await insertRows(
      queryRunner,
      'seat_holds',
      [
        'bookingId',
        'showtimeId',
        'seatId',
        'userId',
        'heldAt',
        'expiredAt',
        'status',
      ],
      drafts.flatMap((d, i) => d.holds.map((hold) => [bookingIds[i], ...hold])),
    );
    await insertRows(
      queryRunner,
      'tickets',
      [
        'bookingId',
        'seatId',
        'ticketPriceId',
        'showtimeId',
        'qrCode',
        'price',
        'isCheckedIn',
        'checkedInAt',
        'checkedInByStaffId',
        'status',
        'createdAt',
      ],
      drafts.flatMap((d, i) =>
        d.tickets.map((ticket) => [bookingIds[i], ...ticket]),
      ),
    );

    // Bước 6: Cập nhật điểm thưởng và tạo vài thông báo gần đây cho mỗi khách
    for (const customer of customers) {
      await queryRunner.query(
        `UPDATE "users" SET "loyaltyPoints" = $1 WHERE "id" = $2`,
        [customer.points, customer.id],
      );
    }
    const messages = [
      [
        'Đặt vé thành công',
        'Vé điện tử kèm mã QR đã có trong mục Vé của tôi.',
        'TICKET_CONFIRM',
        '/account/tickets',
      ],
      [
        'Sắp đến giờ chiếu',
        'Vui lòng có mặt trước giờ chiếu 15 phút.',
        'SHOWTIME_REMINDER',
        '/account/tickets',
      ],
      [
        'Ưu đãi cuối tuần',
        'Xem các mã giảm giá đang áp dụng tại CinePulse.',
        'PROMOTION',
        '/promotions',
      ],
      [
        'Bạn vừa được cộng điểm',
        'Điểm thưởng từ đơn vé gần nhất đã vào tài khoản.',
        'ACCOUNT',
        '/account/profile',
      ],
    ];
    await insertRows(
      queryRunner,
      'notifications',
      [
        'userId',
        'subject',
        'content',
        'type',
        'link',
        'isSent',
        'sentAt',
        'isRead',
        'readAt',
        'createdAt',
      ],
      customers.flatMap((customer) =>
        messages.map((message) => {
          const createdAt = new Date(now - random() * 30 * DAY_MS);
          const isRead = random() < 0.6;
          return [
            customer.id,
            ...message,
            true,
            createdAt,
            isRead,
            isRead ? createdAt : null,
            createdAt,
          ];
        }),
      ),
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // Đơn demo có dạng BK2026 + 5 số từ 20001; đơn do app tạo luôn có dấu gạch (BK-...)
    const demoBookings = `SELECT "id" FROM "bookings" WHERE "bookingCode" ~ '^BK2026[2-9][0-9]{4}$'`;
    // Hoàn lại điểm thưởng đã cộng trước khi xóa đơn demo
    await queryRunner.query(`
      UPDATE "users" u SET "loyaltyPoints" = GREATEST(0, u."loyaltyPoints" - d.points)
      FROM (
        SELECT "userId", sum(floor("totalAmount" * ${EARN_RATE}) - "pointsUsed")::int AS points
        FROM "bookings" WHERE "status" = 'PAID' AND "id" IN (${demoBookings}) GROUP BY "userId"
      ) d WHERE u."id" = d."userId"
    `);
    for (const table of [
      'tickets',
      'seat_holds',
      'payments',
      'booking_concessions',
    ]) {
      await queryRunner.query(
        `DELETE FROM "${table}" WHERE "bookingId" IN (${demoBookings})`,
      );
    }
    await queryRunner.query(
      `DELETE FROM "bookings" WHERE "id" IN (${demoBookings})`,
    );
    await queryRunner.query(
      `DELETE FROM "showtimes" s WHERE s."createdAt" = $1 AND NOT EXISTS (SELECT 1 FROM "bookings" b WHERE b."showtimeId" = s."id")`,
      [SHOWTIME_MARKER],
    );
    // Tài khoản và thông báo được giữ lại vì có thể đã phát sinh hoạt động thật
  }
}
