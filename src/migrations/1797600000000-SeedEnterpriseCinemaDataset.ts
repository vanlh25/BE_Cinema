import * as bcrypt from 'bcrypt';
import { MigrationInterface, QueryRunner } from 'typeorm';
import { SEED_CONCESSIONS, SEED_MOVIES } from './data/seed-catalog';

const BCRYPT_ROUNDS = 10;
const SEED_PASSWORD_PLAIN = '123456';

interface ISeedUser {
  fullName: string;
  dateOfBirth: string;
  gender: 'MALE' | 'FEMALE' | 'OTHER';
  phone: string;
  email: string;
  role: 'ADMIN' | 'STAFF' | 'CUSTOMER';
  status: 'ACTIVE' | 'BLOCKED';
  loyaltyPoints: number;
  daysAgoCreated: number;
}

const SEED_USERS: ISeedUser[] = [
  // Quản trị viên
  {
    fullName: 'Nguyễn Hoàng Minh',
    dateOfBirth: '1991-04-12',
    gender: 'MALE',
    phone: '0901122334',
    email: 'admin01@gmail.com',
    role: 'ADMIN',
    status: 'ACTIVE',
    loyaltyPoints: 0,
    daysAgoCreated: 365,
  },
  {
    fullName: 'Trần Thị Thanh Thảo',
    dateOfBirth: '1993-08-25',
    gender: 'FEMALE',
    phone: '0909887766',
    email: 'tranthithanhthao.cinema@gmail.com',
    role: 'ADMIN',
    status: 'ACTIVE',
    loyaltyPoints: 0,
    daysAgoCreated: 340,
  },
  // Nhân viên rạp (gồm 3 đang hoạt động và 1 đã khóa)
  {
    fullName: 'Lê Quang Huy',
    dateOfBirth: '1997-02-18',
    gender: 'MALE',
    phone: '0912345678',
    email: 'staff01@gmail.com',
    role: 'STAFF',
    status: 'ACTIVE',
    loyaltyPoints: 1200,
    daysAgoCreated: 300,
  },
  {
    fullName: 'Phạm Minh Tuấn',
    dateOfBirth: '1998-06-10',
    gender: 'MALE',
    phone: '0913456789',
    email: 'phamminhtuan.boxoffice@gmail.com',
    role: 'STAFF',
    status: 'ACTIVE',
    loyaltyPoints: 500,
    daysAgoCreated: 260,
  },
  {
    fullName: 'Võ Ngọc Anh',
    dateOfBirth: '1999-11-04',
    gender: 'FEMALE',
    phone: '0914567890',
    email: 'vongocanh.checkin@gmail.com',
    role: 'STAFF',
    status: 'ACTIVE',
    loyaltyPoints: 800,
    daysAgoCreated: 220,
  },
  {
    fullName: 'Đặng Khánh Linh',
    dateOfBirth: '1996-09-14',
    gender: 'FEMALE',
    phone: '0915678901',
    email: 'dangkhanhlinh.exstaff@gmail.com',
    role: 'STAFF',
    status: 'BLOCKED',
    loyaltyPoints: 0,
    daysAgoCreated: 280,
  },
  // Khách hàng đa dạng ngữ cảnh thực tế
  {
    fullName: 'Nguyễn Thùy Dương',
    dateOfBirth: '1998-05-19',
    gender: 'FEMALE',
    phone: '0938112233',
    email: 'user01@gmail.com',
    role: 'CUSTOMER',
    status: 'ACTIVE',
    loyaltyPoints: 65000,
    daysAgoCreated: 240,
  },
  {
    fullName: 'Hoàng Minh Đức',
    dateOfBirth: '1994-03-22',
    gender: 'MALE',
    phone: '0938223344',
    email: 'hoangminhduc94@gmail.com',
    role: 'CUSTOMER',
    status: 'ACTIVE',
    loyaltyPoints: 120000,
    daysAgoCreated: 230,
  },
  {
    fullName: 'Trần Thị Kim Ngân',
    dateOfBirth: '1998-07-30',
    gender: 'FEMALE',
    phone: '0938334455',
    email: 'tranthikimngan98@gmail.com',
    role: 'CUSTOMER',
    status: 'ACTIVE',
    loyaltyPoints: 48000,
    daysAgoCreated: 210,
  },
  {
    fullName: 'Phạm Gia Hân',
    dateOfBirth: '2001-10-15',
    gender: 'FEMALE',
    phone: '0938445566',
    email: 'phamgiahan2001@gmail.com',
    role: 'CUSTOMER',
    status: 'ACTIVE',
    loyaltyPoints: 15000,
    daysAgoCreated: 185,
  },
  {
    fullName: 'Lê Hoàng Nam',
    dateOfBirth: '1992-01-08',
    gender: 'MALE',
    phone: '0938556677',
    email: 'lehoangnam92@gmail.com',
    role: 'CUSTOMER',
    status: 'ACTIVE',
    loyaltyPoints: 85000,
    daysAgoCreated: 175,
  },
  {
    fullName: 'Vũ Minh Khánh',
    dateOfBirth: '1996-12-03',
    gender: 'OTHER',
    phone: '0938667788',
    email: 'vuminhkhanh96@gmail.com',
    role: 'CUSTOMER',
    status: 'ACTIVE',
    loyaltyPoints: 0, // Khách hàng mới tinh chưa có đơn nào
    daysAgoCreated: 5,
  },
  {
    fullName: 'Bùi Trung Tín',
    dateOfBirth: '1989-08-11',
    gender: 'MALE',
    phone: '0938778899',
    email: 'buitrungtin89@gmail.com',
    role: 'CUSTOMER',
    status: 'BLOCKED', // Tài khoản khách hàng bị khóa
    loyaltyPoints: 4000,
    daysAgoCreated: 150,
  },
  {
    fullName: 'Ngô Thanh Hằng',
    dateOfBirth: '1995-04-28',
    gender: 'FEMALE',
    phone: '0971112233',
    email: 'ngothanhhang95@gmail.com',
    role: 'CUSTOMER',
    status: 'ACTIVE',
    loyaltyPoints: 34000,
    daysAgoCreated: 145,
  },
  {
    fullName: 'Đoàn Bảo Long',
    dateOfBirth: '1997-09-09',
    gender: 'MALE',
    phone: '0972223344',
    email: 'doanbaolong97@gmail.com',
    role: 'CUSTOMER',
    status: 'ACTIVE',
    loyaltyPoints: 52000,
    daysAgoCreated: 140,
  },
  {
    fullName: 'Huỳnh Ngọc Mai',
    dateOfBirth: '1999-06-17',
    gender: 'FEMALE',
    phone: '0973334455',
    email: 'huynhngocmai99@gmail.com',
    role: 'CUSTOMER',
    status: 'ACTIVE',
    loyaltyPoints: 22000,
    daysAgoCreated: 130,
  },
  {
    fullName: 'Dương Quốc Bảo',
    dateOfBirth: '1991-11-21',
    gender: 'MALE',
    phone: '0974445566',
    email: 'duongquocbao91@gmail.com',
    role: 'CUSTOMER',
    status: 'ACTIVE',
    loyaltyPoints: 91000,
    daysAgoCreated: 120,
  },
  {
    fullName: 'Lý Phương Thảo',
    dateOfBirth: '2000-02-14',
    gender: 'FEMALE',
    phone: '0975556677',
    email: 'lyphuongthao2000@gmail.com',
    role: 'CUSTOMER',
    status: 'ACTIVE',
    loyaltyPoints: 18500,
    daysAgoCreated: 110,
  },
  {
    fullName: 'Trương Tấn Phát',
    dateOfBirth: '1993-07-07',
    gender: 'MALE',
    phone: '0976667788',
    email: 'truongtanphat93@gmail.com',
    role: 'CUSTOMER',
    status: 'ACTIVE',
    loyaltyPoints: 41000,
    daysAgoCreated: 100,
  },
  {
    fullName: 'Cao Mỹ Duyên',
    dateOfBirth: '1998-03-12',
    gender: 'FEMALE',
    phone: '0977778899',
    email: 'caomyduyen98@gmail.com',
    role: 'CUSTOMER',
    status: 'ACTIVE',
    loyaltyPoints: 29000,
    daysAgoCreated: 95,
  },
  {
    fullName: 'Đinh Văn Thành',
    dateOfBirth: '1990-05-05',
    gender: 'MALE',
    phone: '0978889900',
    email: 'dinhvanthanh90@gmail.com',
    role: 'CUSTOMER',
    status: 'ACTIVE',
    loyaltyPoints: 63000,
    daysAgoCreated: 85,
  },
  {
    fullName: 'Lương Hạnh Nhi',
    dateOfBirth: '2002-08-29',
    gender: 'FEMALE',
    phone: '0981112233',
    email: 'luonghanhnhi2002@gmail.com',
    role: 'CUSTOMER',
    status: 'ACTIVE',
    loyaltyPoints: 12500,
    daysAgoCreated: 70,
  },
  {
    fullName: 'Mai Hoàng Phúc',
    dateOfBirth: '1995-12-19',
    gender: 'MALE',
    phone: '0982223344',
    email: 'maihoangphuc95@gmail.com',
    role: 'CUSTOMER',
    status: 'ACTIVE',
    loyaltyPoints: 37500,
    daysAgoCreated: 60,
  },
  {
    fullName: 'Tôn Nữ Quỳnh Anh',
    dateOfBirth: '1997-04-02',
    gender: 'FEMALE',
    phone: '0983334455',
    email: 'tonnuquynhanh97@gmail.com',
    role: 'CUSTOMER',
    status: 'ACTIVE',
    loyaltyPoints: 27000,
    daysAgoCreated: 50,
  },
  {
    fullName: 'Nguyễn Khắc Việt',
    dateOfBirth: '1988-10-31',
    gender: 'MALE',
    phone: '0984445566',
    email: 'nguyenkhacviet88@gmail.com',
    role: 'CUSTOMER',
    status: 'ACTIVE',
    loyaltyPoints: 76000,
    daysAgoCreated: 45,
  },
  {
    fullName: 'Trần Bảo Ngọc',
    dateOfBirth: '2003-01-24',
    gender: 'FEMALE',
    phone: '0985556677',
    email: 'tranbaongoc2003@gmail.com',
    role: 'CUSTOMER',
    status: 'ACTIVE',
    loyaltyPoints: 9000,
    daysAgoCreated: 30,
  },
  {
    fullName: 'Phùng Đức Tài',
    dateOfBirth: '1994-06-06',
    gender: 'MALE',
    phone: '0986667788',
    email: 'phungductai94@gmail.com',
    role: 'CUSTOMER',
    status: 'ACTIVE',
    loyaltyPoints: 44000,
    daysAgoCreated: 20,
  },
  {
    fullName: 'Hà Thúy Vy',
    dateOfBirth: '1999-11-11',
    gender: 'FEMALE',
    phone: '0987778899',
    email: 'hathuyvy99@gmail.com',
    role: 'CUSTOMER',
    status: 'ACTIVE',
    loyaltyPoints: 19500,
    daysAgoCreated: 12,
  },
];

const SEED_CINEMAS = [
  {
    name: 'CinePulse Vincom Đồng Khởi',
    address: '72 Lê Thánh Tôn, Phường Bến Nghé, Quận 1, TP. Hồ Chí Minh',
    phone: '02838221001',
    email: 'dongkhoi@cinepulse.vn',
    status: 'ACTIVE',
  },
  {
    name: 'CinePulse Landmark 81',
    address: '772 Điện Biên Phủ, Phường 22, Quận Bình Thạnh, TP. Hồ Chí Minh',
    phone: '02838221002',
    email: 'landmark81@cinepulse.vn',
    status: 'ACTIVE',
  },
  {
    name: 'CinePulse Crescent Mall',
    address: '101 Tôn Dật Tiên, Phường Tân Phú, Quận 7, TP. Hồ Chí Minh',
    phone: '02838221003',
    email: 'crescent@cinepulse.vn',
    status: 'ACTIVE',
  },
  {
    name: 'CinePulse Royal City',
    address: '72A Nguyễn Trãi, Phường Thượng Đình, Quận Thanh Xuân, Hà Nội',
    phone: '02438221004',
    email: 'royalcity@cinepulse.vn',
    status: 'ACTIVE',
  },
  {
    name: 'CinePulse Lotte West Lake',
    address: '272 Võ Chí Công, Phường Phú Thượng, Quận Tây Hồ, Hà Nội',
    phone: '02438221005',
    email: 'westlake@cinepulse.vn',
    status: 'ACTIVE',
  },
  {
    name: 'CinePulse Sông Hàn Đà Nẵng',
    address: '910A Ngô Quyền, Phường An Hải Bắc, Quận Sơn Trà, Đà Nẵng',
    phone: '02363821006',
    email: 'danang@cinepulse.vn',
    status: 'MAINTENANCE',
  },
] as const;

const ROOM_BLUEPRINTS = [
  {
    name: 'Phòng 01 - Standard',
    roomType: 'STANDARD',
    rows: 8,
    columns: 10,
    totalSeats: 80,
    isCouple: false,
  },
  {
    name: 'Phòng 02 - VIP Lounge',
    roomType: 'VIP',
    rows: 4,
    columns: 10,
    totalSeats: 40,
    isCouple: false,
  },
  {
    name: 'Phòng 03 - IMAX Laser',
    roomType: 'IMAX',
    rows: 10,
    columns: 12,
    totalSeats: 120,
    isCouple: false,
  },
  {
    name: 'Phòng 04 - Sweetbox Couple',
    roomType: 'COUPLE',
    rows: 2,
    columns: 10,
    totalSeats: 20,
    isCouple: true,
  },
] as const;

const TICKET_PRICES = [
  { roomType: 'STANDARD', dayType: 'WEEKDAY', price: 85000 },
  { roomType: 'STANDARD', dayType: 'WEEKEND', price: 105000 },
  { roomType: 'VIP', dayType: 'WEEKDAY', price: 125000 },
  { roomType: 'VIP', dayType: 'WEEKEND', price: 155000 },
  { roomType: 'IMAX', dayType: 'WEEKDAY', price: 165000 },
  { roomType: 'IMAX', dayType: 'WEEKEND', price: 205000 },
  { roomType: 'COUPLE', dayType: 'WEEKDAY', price: 190000 },
  { roomType: 'COUPLE', dayType: 'WEEKEND', price: 230000 },
] as const;

function dateOnlyOffsetDays(offsetDays: number): string {
  const d = new Date(Date.now() + offsetDays * 86400000);
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh',
  }).format(d);
}

function vnDateTime(offsetDays: number, hour: number, minute: number): Date {
  const dateStr = dateOnlyOffsetDays(offsetDays);
  const hh = String(hour).padStart(2, '0');
  const mm = String(minute).padStart(2, '0');
  return new Date(`${dateStr}T${hh}:${mm}:00+07:00`);
}

function getVietnamDayType(date: Date): 'WEEKDAY' | 'WEEKEND' {
  const weekday = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Ho_Chi_Minh',
    weekday: 'short',
  }).format(date);
  return weekday === 'Sat' || weekday === 'Sun' ? 'WEEKEND' : 'WEEKDAY';
}

/** Cộng số ngày vào chuỗi YYYY-MM-DD, trả về cùng định dạng. */
function addDays(date: string, days: number): string {
  return new Date(Date.parse(date) + days * 86400000)
    .toISOString()
    .slice(0, 10);
}

export class SeedEnterpriseCinemaDataset1797600000000 implements MigrationInterface {
  name = 'SeedEnterpriseCinemaDataset1797600000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // Đảm bảo idempotent: bỏ qua nếu bộ dữ liệu doanh nghiệp đã tồn tại
    const existingSeed = (await queryRunner.query(
      `SELECT id FROM "users" WHERE "email" = 'admin01@gmail.com' LIMIT 1`,
    )) as Array<{ id: number }>;
    if (existingSeed.length > 0) {
      return;
    }

    const passwordHash = await bcrypt.hash(SEED_PASSWORD_PLAIN, BCRYPT_ROUNDS);

    // 1. Nạp 28 tài khoản người dùng đa vai trò & đa ngữ cảnh
    const userValues: unknown[] = [];
    const userPlaceholders: string[] = [];
    SEED_USERS.forEach((u, idx) => {
      const base = idx * 10;
      const createdAt = new Date(Date.now() - u.daysAgoCreated * 86400000);
      userPlaceholders.push(
        `($${base + 1}, $${base + 2}, $${base + 3}, $${base + 4}, $${base + 5}, $${base + 6}, $${base + 7}, $${base + 8}, $${base + 9}, $${base + 10}, 0)`,
      );
      userValues.push(
        u.fullName,
        u.dateOfBirth,
        u.gender,
        u.phone,
        u.email,
        passwordHash,
        u.role,
        u.status,
        u.loyaltyPoints,
        createdAt,
      );
    });
    const insertedUsers = (await queryRunner.query(
      `INSERT INTO "users" ("fullName", "dateOfBirth", "gender", "phone", "email", "password", "role", "status", "loyaltyPoints", "createdAt", "tokenVersion")
       VALUES ${userPlaceholders.join(', ')}
       RETURNING id, email, role`,
      userValues,
    )) as Array<{ id: number; email: string; role: string }>;

    const userIdByEmail = new Map<string, number>(
      insertedUsers.map((u) => [u.email, u.id]),
    );
    const staff01Id = userIdByEmail.get('staff01@gmail.com')!;
    const staff02Id = userIdByEmail.get('phamminhtuan.boxoffice@gmail.com')!;
    const user01Id = userIdByEmail.get('user01@gmail.com')!;
    const activeCustomers = insertedUsers.filter(
      (u) =>
        u.role === 'CUSTOMER' &&
        u.email !== 'vuminhkhanh96@gmail.com' &&
        u.email !== 'buitrungtin89@gmail.com',
    );

    // 2. Nạp 6 cụm rạp chiếu phim
    const cinemaValues: unknown[] = [];
    const cinemaPlaceholders: string[] = [];
    SEED_CINEMAS.forEach((c, idx) => {
      const base = idx * 5;
      cinemaPlaceholders.push(
        `($${base + 1}, $${base + 2}, $${base + 3}, $${base + 4}, $${base + 5}, NOW(), NOW())`,
      );
      cinemaValues.push(c.name, c.address, c.phone, c.email, c.status);
    });
    const insertedCinemas = (await queryRunner.query(
      `INSERT INTO "cinemas" ("name", "address", "phone", "email", "status", "createdAt", "updatedAt")
       VALUES ${cinemaPlaceholders.join(', ')}
       RETURNING id, name, status`,
      cinemaValues,
    )) as Array<{ id: number; name: string; status: string }>;

    // 3. Nạp 24 phòng chiếu (4 loại phòng mỗi rạp)
    const roomValues: unknown[] = [];
    const roomPlaceholders: string[] = [];
    let roomParamIdx = 0;
    for (const cinema of insertedCinemas) {
      for (const bp of ROOM_BLUEPRINTS) {
        const roomStatus =
          cinema.status === 'MAINTENANCE'
            ? 'MAINTENANCE'
            : cinema.name.includes('Crescent') && bp.roomType === 'COUPLE'
              ? 'MAINTENANCE'
              : 'ACTIVE';
        const base = roomParamIdx * 8;
        roomPlaceholders.push(
          `($${base + 1}, $${base + 2}, $${base + 3}, $${base + 4}, $${base + 5}, $${base + 6}, $${base + 7}, $${base + 8}, NOW(), NOW())`,
        );
        roomValues.push(
          cinema.id,
          bp.name,
          bp.totalSeats,
          bp.rows,
          bp.columns,
          bp.isCouple,
          bp.roomType,
          roomStatus,
        );
        roomParamIdx++;
      }
    }
    const insertedRooms = (await queryRunner.query(
      `INSERT INTO "rooms" ("cinemaId", "name", "totalSeats", "rows", "columns", "isCouple", "roomType", "status", "createdAt", "updatedAt")
       VALUES ${roomPlaceholders.join(', ')}
       RETURNING id, "cinemaId", "roomType", rows, columns, status`,
      roomValues,
    )) as Array<{
      id: number;
      cinemaId: number;
      roomType: 'STANDARD' | 'VIP' | 'IMAX' | 'COUPLE';
      rows: number;
      columns: number;
      status: string;
    }>;

    // 4. Sinh toàn bộ ghế vật lý cho 24 phòng theo batch (kèm vài ghế MAINTENANCE thực tế)
    const seatsByRoom = new Map<
      number,
      Array<{ id: number; label: string; status: string }>
    >();
    for (const room of insertedRooms) {
      const seatVals: unknown[] = [];
      const seatPhs: string[] = [];
      let sIdx = 0;
      for (let r = 0; r < room.rows; r++) {
        const rowChar = String.fromCharCode(65 + r);
        for (let c = 1; c <= room.columns; c++) {
          const label = `${rowChar}${c}`;
          const isMaint =
            (room.roomType === 'STANDARD' && label === 'C5') ||
            (room.roomType === 'VIP' && label === 'B8') ||
            (room.roomType === 'IMAX' && label === 'E6');
          const base = sIdx * 5;
          seatPhs.push(
            `($${base + 1}, $${base + 2}, $${base + 3}, $${base + 4}, $${base + 5})`,
          );
          seatVals.push(
            room.id,
            rowChar,
            c,
            label,
            isMaint ? 'MAINTENANCE' : 'EMPTY',
          );
          sIdx++;
        }
      }
      const createdSeats = (await queryRunner.query(
        `INSERT INTO "seats" ("roomId", "row", "number", "label", "status")
         VALUES ${seatPhs.join(', ')}
         RETURNING id, label, status`,
        seatVals,
      )) as Array<{ id: number; label: string; status: string }>;
      seatsByRoom.set(room.id, createdSeats);
    }

    // 5. Nạp đủ 8 cấu hình bảng giá vé (4 loại phòng × 2 loại ngày)
    const tpVals: unknown[] = [];
    const tpPhs: string[] = [];
    TICKET_PRICES.forEach((tp, idx) => {
      const base = idx * 3;
      tpPhs.push(`($${base + 1}, $${base + 2}, $${base + 3})`);
      tpVals.push(tp.roomType, tp.dayType, tp.price);
    });
    const insertedPrices = (await queryRunner.query(
      `INSERT INTO "ticket_prices" ("roomType", "dayType", "price")
       VALUES ${tpPhs.join(', ')}
       ON CONFLICT ("roomType", "dayType") DO UPDATE SET "price" = EXCLUDED."price"
       RETURNING id, "roomType", "dayType", price`,
      tpVals,
    )) as Array<{
      id: number;
      roomType: string;
      dayType: string;
      price: number;
    }>;

    const priceMap = new Map<string, { id: number; price: number }>(
      insertedPrices.map((p) => [
        `${p.roomType}:${p.dayType}`,
        { id: p.id, price: p.price },
      ]),
    );

    // 6. Nạp toàn bộ phim thật (100% poster Cloudinary đã upload trước) theo batch 50 phim/lượt
    const insertedMovies: Array<{
      id: number;
      title: string;
      durationMinutes: number;
      status: string;
    }> = [];
    const MOVIE_BATCH_SIZE = 50;
    for (let start = 0; start < SEED_MOVIES.length; start += MOVIE_BATCH_SIZE) {
      const batch = SEED_MOVIES.slice(start, start + MOVIE_BATCH_SIZE);
      const mVals: unknown[] = [];
      const mPhs: string[] = [];
      batch.forEach((m, i) => {
        const globalIdx = start + i;
        // Ngày công chiếu lấy theo dữ liệu thật; ngày ngừng chiếu là quyết định kinh doanh của rạp
        const releaseDate = m.releaseDate;
        const screeningEndDate =
          m.status === 'NOW_SHOWING'
            ? dateOnlyOffsetDays(30 + (globalIdx % 45))
            : addDays(releaseDate, 60);
        const base = i * 13;
        mPhs.push(
          `($${base + 1}, $${base + 2}, $${base + 3}, $${base + 4}, $${base + 5}, $${base + 6}, $${base + 7}, $${base + 8}, $${base + 9}, $${base + 10}, $${base + 11}, $${base + 12}, $${base + 13}, NOW(), NOW())`,
        );
        mVals.push(
          m.title,
          m.genre,
          m.durationMinutes,
          m.director,
          m.cast,
          releaseDate,
          screeningEndDate,
          m.description,
          m.language,
          m.ageLimit,
          m.posterUrl,
          m.trailerUrl,
          m.status,
        );
      });
      const batchRows = (await queryRunner.query(
        `INSERT INTO "movies" ("title", "genre", "durationMinutes", "director", "cast", "releaseDate", "screeningEndDate", "description", "language", "ageLimit", "posterUrl", "trailerUrl", "status", "createdAt", "updatedAt")
         VALUES ${mPhs.join(', ')}
         RETURNING id, title, "durationMinutes", status`,
        mVals,
      )) as Array<{
        id: number;
        title: string;
        durationMinutes: number;
        status: string;
      }>;
      insertedMovies.push(...batchRows);
    }

    const nowShowingMovies = insertedMovies.filter(
      (m) => m.status === 'NOW_SHOWING',
    );

    // 7. Nạp 12 sản phẩm bắp nước & combo (100% ảnh Cloudinary đã upload trước)
    const cVals: unknown[] = [];
    const cPhs: string[] = [];
    SEED_CONCESSIONS.forEach((c, idx) => {
      const base = idx * 6;
      cPhs.push(
        `($${base + 1}, $${base + 2}, $${base + 3}, $${base + 4}, $${base + 5}, $${base + 6})`,
      );
      cVals.push(
        c.name,
        c.description,
        c.imageUrl,
        c.price,
        c.stockQuantity,
        c.isActive,
      );
    });
    const insertedConcessions = (await queryRunner.query(
      `INSERT INTO "concession_products" ("name", "description", "imageUrl", "price", "stockQuantity", "isActive")
       VALUES ${cPhs.join(', ')}
       RETURNING id, name, price, "stockQuantity", "isActive"`,
      cVals,
    )) as Array<{
      id: number;
      name: string;
      price: number;
      stockQuantity: number;
      isActive: boolean;
    }>;

    // 8. Nạp 10 chương trình khuyến mãi đa trạng thái thực tế
    const promotionsData = [
      {
        code: 'CINEPULSE20',
        description:
          'Giảm 20% tổng giá trị đơn vé và bắp nước cho thành viên đặt trực tuyến.',
        discountType: 'PERCENTAGE',
        discountValue: 20,
        movieId: null,
        startDate: dateOnlyOffsetDays(-20),
        endDate: dateOnlyOffsetDays(40),
        maxUsage: 500,
        usedCount: 142,
        isActive: true,
      },
      {
        code: 'GIAM30K',
        description:
          'Giảm ngay 30.000₫ cho mọi suất chiếu từ Thứ 2 đến Chủ Nhật tại toàn hệ thống.',
        discountType: 'FIXED_AMOUNT',
        discountValue: 30000,
        movieId: null,
        startDate: dateOnlyOffsetDays(-15),
        endDate: dateOnlyOffsetDays(35),
        maxUsage: 300,
        usedCount: 88,
        isActive: true,
      },
      {
        code: 'MOVIEHOT50K',
        description: `Ưu đãi đặc biệt giảm 50.000₫ dành riêng cho khán giả xem "${nowShowingMovies[0]?.title ?? 'Phim nổi bật'}".`,
        discountType: 'FIXED_AMOUNT',
        discountValue: 50000,
        movieId: nowShowingMovies[0]?.id ?? null,
        startDate: dateOnlyOffsetDays(-10),
        endDate: dateOnlyOffsetDays(25),
        maxUsage: 100,
        usedCount: 15,
        isActive: true,
      },
      {
        code: 'WEEKEND15',
        description:
          'Giảm 15% không giới hạn lượt sử dụng cho các buổi chiếu cuối tuần.',
        discountType: 'PERCENTAGE',
        discountValue: 15,
        movieId: null,
        startDate: dateOnlyOffsetDays(-30),
        endDate: dateOnlyOffsetDays(50),
        maxUsage: null,
        usedCount: 64,
        isActive: true,
      },
      {
        code: 'MEMBER10',
        description:
          'Tri ân khách hàng thân thiết CinePulse: giảm 10% mọi đơn đặt vé online.',
        discountType: 'PERCENTAGE',
        discountValue: 10,
        movieId: null,
        startDate: dateOnlyOffsetDays(-40),
        endDate: dateOnlyOffsetDays(60),
        maxUsage: 1000,
        usedCount: 210,
        isActive: true,
      },
      {
        code: 'BLOCKBUSTER25',
        description: `Giảm 25% vé xem "${nowShowingMovies[1]?.title ?? 'Bom tấn tháng này'}" trên toàn quốc.`,
        discountType: 'PERCENTAGE',
        discountValue: 25,
        movieId: nowShowingMovies[1]?.id ?? null,
        startDate: dateOnlyOffsetDays(-5),
        endDate: dateOnlyOffsetDays(20),
        maxUsage: 200,
        usedCount: 41,
        isActive: true,
      },
      {
        code: 'EXPIRED2025',
        description: 'Chương trình ưu đãi đã kết thúc thời hạn áp dụng.',
        discountType: 'FIXED_AMOUNT',
        discountValue: 25000,
        movieId: null,
        startDate: dateOnlyOffsetDays(-60),
        endDate: dateOnlyOffsetDays(-10),
        maxUsage: 200,
        usedCount: 112,
        isActive: true,
      },
      {
        code: 'COMINGSOON30',
        description: 'Ưu đãi đặt trước tháng sau (chưa đến ngày hiệu lực).',
        discountType: 'PERCENTAGE',
        discountValue: 30,
        movieId: null,
        startDate: dateOnlyOffsetDays(10),
        endDate: dateOnlyOffsetDays(45),
        maxUsage: 150,
        usedCount: 0,
        isActive: true,
      },
      {
        code: 'SOLDOUT50',
        description: 'Flash Sale giảm 50% (đã hết toàn bộ lượt phát hành).',
        discountType: 'PERCENTAGE',
        discountValue: 50,
        movieId: null,
        startDate: dateOnlyOffsetDays(-10),
        endDate: dateOnlyOffsetDays(15),
        maxUsage: 50,
        usedCount: 50,
        isActive: true,
      },
      {
        code: 'OLDINACTIVE',
        description: 'Mã ưu đãi nội bộ đã tạm ngừng áp dụng.',
        discountType: 'FIXED_AMOUNT',
        discountValue: 20000,
        movieId: null,
        startDate: dateOnlyOffsetDays(-20),
        endDate: dateOnlyOffsetDays(20),
        maxUsage: 100,
        usedCount: 12,
        isActive: false,
      },
    ];
    const pVals: unknown[] = [];
    const pPhs: string[] = [];
    promotionsData.forEach((p, idx) => {
      const base = idx * 10;
      pPhs.push(
        `($${base + 1}, $${base + 2}, $${base + 3}, $${base + 4}, $${base + 5}, $${base + 6}, $${base + 7}, $${base + 8}, $${base + 9}, $${base + 10})`,
      );
      pVals.push(
        p.code,
        p.description,
        p.discountType,
        p.discountValue,
        p.movieId,
        p.startDate,
        p.endDate,
        p.maxUsage,
        p.usedCount,
        p.isActive,
      );
    });
    const insertedPromotions = (await queryRunner.query(
      `INSERT INTO "promotions" ("code", "description", "discountType", "discountValue", "movieId", "startDate", "endDate", "maxUsage", "usedCount", "isActive")
       VALUES ${pPhs.join(', ')}
       RETURNING id, code`,
      pVals,
    )) as Array<{ id: number; code: string }>;
    const promoIdByCode = new Map<string, number>(
      insertedPromotions.map((p) => [p.code, p.id]),
    );

    // 9. Tạo lịch chiếu thực tế không trùng lịch:
    //    - 2 suất chiếu sắp mở cửa (+25 phút) dùng ngay cho Staff Check-in QR & Booking live
    //    - 90 suất quá khứ (COMPLETED) trải đều 24 ngày qua cho biểu đồ doanh thu & hiệu suất phim
    //    - 80 suất tương lai (SCHEDULED) trong 5 ngày tới trên 5 rạp ACTIVE
    //    - 4 suất CANCELLED
    const activeRooms = insertedRooms.filter((r) => r.status === 'ACTIVE');
    interface IShowtimeInsert {
      movieId: number;
      roomId: number;
      publicStartTime: Date;
      movieStartTime: Date;
      movieEndTime: Date;
      roomReleaseTime: Date;
      preShowMinutes: number;
      postMovieBufferMinutes: number;
      format: 'FORMAT_2D' | 'FORMAT_3D' | 'IMAX';
      status: 'SCHEDULED' | 'ACTIVE' | 'COMPLETED' | 'CANCELLED';
      tag?: string;
    }

    const showtimesToInsert: IShowtimeInsert[] = [];
    const usedRoomStartKeys = new Set<string>();

    const pushShowtime = (
      movie: { id: number; durationMinutes: number },
      room: { id: number; roomType: string },
      publicStart: Date,
      status: 'SCHEDULED' | 'ACTIVE' | 'COMPLETED' | 'CANCELLED',
      tag?: string,
    ) => {
      const key = `${room.id}:${publicStart.toISOString()}`;
      if (usedRoomStartKeys.has(key)) return;
      usedRoomStartKeys.add(key);

      const preShow = 10;
      const postBuffer = 15;
      const movieStart = new Date(publicStart.getTime() + preShow * 60000);
      const movieEnd = new Date(
        movieStart.getTime() + movie.durationMinutes * 60000,
      );
      const roomRelease = new Date(movieEnd.getTime() + postBuffer * 60000);
      const format: 'FORMAT_2D' | 'FORMAT_3D' | 'IMAX' =
        room.roomType === 'IMAX'
          ? 'IMAX'
          : room.roomType === 'VIP'
            ? 'FORMAT_3D'
            : 'FORMAT_2D';

      showtimesToInsert.push({
        movieId: movie.id,
        roomId: room.id,
        publicStartTime: publicStart,
        movieStartTime: movieStart,
        movieEndTime: movieEnd,
        roomReleaseTime: roomRelease,
        preShowMinutes: preShow,
        postMovieBufferMinutes: postBuffer,
        format,
        status,
        tag,
      });
    };

    // 9a. 2 suất chiếu trong khung giờ check-in ngay hôm nay (+25 phút và +30 phút)
    const nowMs = Date.now();
    const checkinStart1 = new Date(
      Math.ceil((nowMs + 25 * 60000) / 60000) * 60000,
    );
    const checkinStart2 = new Date(
      Math.ceil((nowMs + 30 * 60000) / 60000) * 60000,
    );
    pushShowtime(
      nowShowingMovies[0],
      activeRooms[0],
      checkinStart1,
      'SCHEDULED',
      'CHECKIN_1',
    );
    pushShowtime(
      nowShowingMovies[1],
      activeRooms[1],
      checkinStart2,
      'SCHEDULED',
      'CHECKIN_2',
    );

    // 9b. 75 suất chiếu lịch sử (COMPLETED) trong 25 ngày qua
    const pastHours = [10, 14, 19];
    for (let dayOffset = -25; dayOffset <= -1; dayOffset++) {
      for (let slotIdx = 0; slotIdx < pastHours.length; slotIdx++) {
        const movie =
          nowShowingMovies[(Math.abs(dayOffset) * 3 + slotIdx) % 18];
        const room =
          activeRooms[(Math.abs(dayOffset) + slotIdx * 4) % activeRooms.length];
        pushShowtime(
          movie,
          room,
          vnDateTime(dayOffset, pastHours[slotIdx], 0),
          'COMPLETED',
        );
      }
    }

    // 9c. 80 suất chiếu sắp tới (SCHEDULED) trong 1..5 ngày tới trên nhiều rạp & định dạng
    const futureHours = [9, 13, 17, 21];
    for (let dayOffset = 1; dayOffset <= 5; dayOffset++) {
      for (let rIdx = 0; rIdx < Math.min(activeRooms.length, 12); rIdx++) {
        const room = activeRooms[rIdx];
        const hour = futureHours[(dayOffset + rIdx) % futureHours.length];
        const movie = nowShowingMovies[(dayOffset * 5 + rIdx) % 24];
        pushShowtime(movie, room, vnDateTime(dayOffset, hour, 30), 'SCHEDULED');
      }
    }

    // 9d. 4 suất chiếu đã hủy (CANCELLED)
    for (let i = 0; i < 4; i++) {
      const room = activeRooms[activeRooms.length - 1 - i];
      const movie = nowShowingMovies[(20 + i) % nowShowingMovies.length];
      pushShowtime(movie, room, vnDateTime(6, 10 + i * 3, 0), 'CANCELLED');
    }

    const insertedShowtimes: Array<{
      id: number;
      movieId: number;
      roomId: number;
      publicStartTime: Date;
      status: string;
    }> = [];
    const SHOWTIME_BATCH = 40;
    for (
      let start = 0;
      start < showtimesToInsert.length;
      start += SHOWTIME_BATCH
    ) {
      const batch = showtimesToInsert.slice(start, start + SHOWTIME_BATCH);
      const stVals: unknown[] = [];
      const stPhs: string[] = [];
      batch.forEach((s, i) => {
        const base = i * 10;
        stPhs.push(
          `($${base + 1}, $${base + 2}, $${base + 3}, $${base + 4}, $${base + 5}, $${base + 6}, $${base + 7}, $${base + 8}, $${base + 9}, $${base + 10}, NOW(), NOW())`,
        );
        stVals.push(
          s.movieId,
          s.roomId,
          s.publicStartTime,
          s.movieStartTime,
          s.movieEndTime,
          s.roomReleaseTime,
          s.preShowMinutes,
          s.postMovieBufferMinutes,
          s.format,
          s.status,
        );
      });
      const rows = (await queryRunner.query(
        `INSERT INTO "showtimes" ("movieId", "roomId", "publicStartTime", "movieStartTime", "movieEndTime", "roomReleaseTime", "preShowMinutes", "postMovieBufferMinutes", "format", "status", "createdAt", "updatedAt")
         VALUES ${stPhs.join(', ')}
         RETURNING id, "movieId", "roomId", "publicStartTime", status`,
        stVals,
      )) as Array<{
        id: number;
        movieId: number;
        roomId: number;
        publicStartTime: Date;
        status: string;
      }>;
      insertedShowtimes.push(...rows);
    }

    const roomById = new Map(insertedRooms.map((r) => [r.id, r]));
    const checkinShowtime1 = insertedShowtimes[0];
    const checkinShowtime2 = insertedShowtimes[1];
    const completedShowtimes = insertedShowtimes.filter(
      (s) => s.status === 'COMPLETED',
    );
    const futureScheduledShowtimes = insertedShowtimes.filter(
      (s) =>
        s.status === 'SCHEDULED' &&
        s.id !== checkinShowtime1.id &&
        s.id !== checkinShowtime2.id,
    );

    // 10. Tạo dữ liệu đơn đặt vé, thanh toán, giữ ghế, vé QR và bắp nước đầy đủ ngữ cảnh thực tế
    let bookingSeq = 1001;
    const usedShowtimeSeats = new Set<string>();
    const activeConcessions = insertedConcessions.filter(
      (c) => c.isActive && c.stockQuantity > 0,
    );

    const pickFreeSeats = (
      showtimeId: number,
      roomId: number,
      count: number,
    ): Array<{ id: number; label: string }> => {
      const roomSeats = (seatsByRoom.get(roomId) ?? []).filter(
        (s) => s.status === 'EMPTY',
      );
      const picked: Array<{ id: number; label: string }> = [];
      for (const seat of roomSeats) {
        const key = `${showtimeId}:${seat.id}`;
        if (!usedShowtimeSeats.has(key)) {
          usedShowtimeSeats.add(key);
          picked.push({ id: seat.id, label: seat.label });
          if (picked.length === count) break;
        }
      }
      return picked;
    };

    const createSeedBooking = async (opts: {
      userId: number | null;
      staffId: number | null;
      showtime: { id: number; roomId: number; publicStartTime: Date };
      seatCount: number;
      status: 'PAID' | 'PENDING' | 'CANCELLED' | 'EXPIRED';
      source: 'ONLINE' | 'OFFLINE';
      method: 'MOMO' | 'VNPAY' | 'PAYPAL' | 'CASH';
      withConcession: boolean;
      promotionCode?: string;
      pointsUsed?: number;
      checkedIn: boolean;
      checkedInByStaffId?: number | null;
      createdAt: Date;
      expiredAt?: Date | null;
    }) => {
      const room = roomById.get(opts.showtime.roomId)!;
      const dayType = getVietnamDayType(
        new Date(opts.showtime.publicStartTime),
      );
      const priceEntry = priceMap.get(`${room.roomType}:${dayType}`)!;
      const seats = pickFreeSeats(
        opts.showtime.id,
        opts.showtime.roomId,
        opts.seatCount,
      );
      if (seats.length === 0) return null;

      const ticketSubtotal = priceEntry.price * seats.length;
      const concessionItem = opts.withConcession
        ? activeConcessions[bookingSeq % activeConcessions.length]
        : null;
      const concessionQty = concessionItem ? 1 + (bookingSeq % 2) : 0;
      const concessionSubtotal = concessionItem
        ? concessionItem.price * concessionQty
        : 0;
      const grossTotal = ticketSubtotal + concessionSubtotal;
      const promoId = opts.promotionCode
        ? (promoIdByCode.get(opts.promotionCode) ?? null)
        : null;
      const promoDiscount =
        opts.promotionCode === 'CINEPULSE20'
          ? Math.floor(grossTotal * 0.2)
          : opts.promotionCode === 'GIAM30K'
            ? 30000
            : 0;
      const pointsUsed = opts.pointsUsed ?? 0;
      const discountAmount = Math.min(grossTotal, promoDiscount + pointsUsed);
      const totalAmount = Math.max(0, grossTotal - discountAmount);
      const bookingCode = `BK2026${String(bookingSeq++).padStart(5, '0')}`;

      const [bookingRow] = (await queryRunner.query(
        `INSERT INTO "bookings" ("userId", "staffId", "showtimeId", "promotionId", "bookingCode", "totalAmount", "discountAmount", "pointsUsed", "status", "source", "expiredAt", "createdAt")
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
         RETURNING id`,
        [
          opts.userId,
          opts.staffId,
          opts.showtime.id,
          promoId,
          bookingCode,
          totalAmount,
          discountAmount,
          pointsUsed,
          opts.status,
          opts.source,
          opts.expiredAt ?? null,
          opts.createdAt,
        ],
      )) as Array<{ id: number }>;

      const bookingId = bookingRow.id;

      // Ghi nhận giao dịch thanh toán tương ứng
      const paymentStatus =
        opts.status === 'PAID'
          ? 'SUCCESS'
          : opts.status === 'PENDING'
            ? 'PENDING'
            : 'FAILED';
      const channel = opts.source === 'OFFLINE' ? 'COUNTER' : 'ONLINE';
      await queryRunner.query(
        `INSERT INTO "payments" ("bookingId", "method", "channel", "amount", "createdAt", "updatedAt", "transactionCode", "status", "paymentDate", "gatewayOrderId")
         VALUES ($1, $2, $3, $4, $5, $5, $6, $7, $8, $9)`,
        [
          bookingId,
          opts.method,
          channel,
          totalAmount,
          opts.createdAt,
          opts.status === 'PAID' ? `TXN-${bookingCode}` : null,
          paymentStatus,
          opts.status === 'PAID'
            ? new Date(opts.createdAt.getTime() + 90000)
            : null,
          `${opts.method}-${bookingCode}`,
        ],
      );

      // Ghi nhận bắp nước kèm theo đơn (nếu có)
      if (concessionItem && concessionQty > 0) {
        await queryRunner.query(
          `INSERT INTO "booking_concessions" ("bookingId", "productId", "quantity", "unitPrice", "subtotal")
           VALUES ($1, $2, $3, $4, $5)`,
          [
            bookingId,
            concessionItem.id,
            concessionQty,
            concessionItem.price,
            concessionSubtotal,
          ],
        );
      }

      // Tạo seat_holds cho đơn PAID hoặc PENDING (đơn CANCELLED/EXPIRED không giữ ghế nữa)
      const holdOwnerId = opts.userId ?? opts.staffId ?? staff01Id;
      if (opts.status === 'PAID' || opts.status === 'PENDING') {
        const holdStatus = opts.status === 'PAID' ? 'CONFIRMED' : 'HOLDING';
        const holdExp =
          opts.expiredAt ?? new Date(opts.createdAt.getTime() + 15 * 60000);
        for (const seat of seats) {
          await queryRunner.query(
            `INSERT INTO "seat_holds" ("bookingId", "showtimeId", "seatId", "userId", "heldAt", "expiredAt", "status")
             VALUES ($1, $2, $3, $4, $5, $6, $7)`,
            [
              bookingId,
              opts.showtime.id,
              seat.id,
              holdOwnerId,
              opts.createdAt,
              holdExp,
              holdStatus,
            ],
          );
        }
      }

      // Xuất vé điện tử QR cho đơn đã thanh toán
      if (opts.status === 'PAID') {
        const ticketStatus = opts.checkedIn ? 'USED' : 'ACTIVE';
        const checkedInAt = opts.checkedIn
          ? new Date(
              new Date(opts.showtime.publicStartTime).getTime() - 15 * 60000,
            )
          : null;
        for (const seat of seats) {
          const qrCode = `TKT-${bookingCode}-${seat.label}`;
          await queryRunner.query(
            `INSERT INTO "tickets" ("bookingId", "seatId", "ticketPriceId", "showtimeId", "qrCode", "price", "isCheckedIn", "checkedInAt", "checkedInByStaffId", "status", "createdAt")
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
            [
              bookingId,
              seat.id,
              priceEntry.id,
              opts.showtime.id,
              qrCode,
              priceEntry.price,
              opts.checkedIn,
              checkedInAt,
              opts.checkedIn ? (opts.checkedInByStaffId ?? staff01Id) : null,
              ticketStatus,
              opts.createdAt,
            ],
          );
        }
      }

      return { bookingId, bookingCode };
    };

    // 10a. 36 đơn lịch sử PAID trải đều 24 ngày qua (phục vụ biểu đồ doanh thu + thống kê phim + lịch sử soát vé)
    const methods: Array<'MOMO' | 'VNPAY' | 'PAYPAL' | 'CASH'> = [
      'MOMO',
      'VNPAY',
      'PAYPAL',
      'CASH',
    ];
    for (let i = 0; i < Math.min(36, completedShowtimes.length); i++) {
      const st = completedShowtimes[i];
      const isPos = i % 4 === 3;
      const customer = activeCustomers[i % activeCustomers.length];
      const createdAt = new Date(
        new Date(st.publicStartTime).getTime() - 3 * 3600000,
      );
      await createSeedBooking({
        userId: isPos && i % 8 === 7 ? null : customer.id, // Gồm cả khách vãng lai POS không gắn userId
        staffId: isPos ? (i % 2 === 0 ? staff01Id : staff02Id) : null,
        showtime: st,
        seatCount: 1 + (i % 3),
        status: 'PAID',
        source: isPos ? 'OFFLINE' : 'ONLINE',
        method: methods[i % methods.length],
        withConcession: i % 2 === 0,
        promotionCode:
          i % 5 === 0 ? 'CINEPULSE20' : i % 7 === 0 ? 'GIAM30K' : undefined,
        pointsUsed: i % 6 === 0 ? 5000 : 0,
        checkedIn: i % 5 !== 4, // 80% đã soát vé, 20% khách không đến (no-show)
        checkedInByStaffId: i % 2 === 0 ? staff01Id : staff02Id,
        createdAt,
      });
    }

    // 10b. 6 đơn PAID sắp chiếu hôm nay (khung giờ check-in đang mở ngay!) — 2 đơn của user01@gmail.com
    await createSeedBooking({
      userId: user01Id,
      staffId: null,
      showtime: checkinShowtime1,
      seatCount: 2,
      status: 'PAID',
      source: 'ONLINE',
      method: 'MOMO',
      withConcession: true,
      promotionCode: 'GIAM30K',
      pointsUsed: 0,
      checkedIn: false, // Vé ACTIVE sẵn sàng cho user01 xem QR và staff01 quét check-in live
      createdAt: new Date(Date.now() - 45 * 60000),
    });
    await createSeedBooking({
      userId: user01Id,
      staffId: null,
      showtime: checkinShowtime2,
      seatCount: 1,
      status: 'PAID',
      source: 'ONLINE',
      method: 'VNPAY',
      withConcession: false,
      checkedIn: true, // Đã soát 1 vé để user01 thấy rõ cả vé đã soát vs chưa soát
      checkedInByStaffId: staff01Id,
      createdAt: new Date(Date.now() - 60 * 60000),
    });
    for (let i = 0; i < 4; i++) {
      const cust = activeCustomers[(i + 1) % activeCustomers.length];
      await createSeedBooking({
        userId: cust.id,
        staffId: i === 3 ? staff01Id : null,
        showtime: i % 2 === 0 ? checkinShowtime1 : checkinShowtime2,
        seatCount: 2,
        status: 'PAID',
        source: i === 3 ? 'OFFLINE' : 'ONLINE',
        method: i === 3 ? 'CASH' : 'MOMO',
        withConcession: i % 2 === 0,
        checkedIn: i === 0,
        checkedInByStaffId: staff01Id,
        createdAt: new Date(Date.now() - (50 + i * 10) * 60000),
      });
    }

    // 10c. 3 đơn PENDING còn hạn (+4 giờ) để kiểm thử thanh toán, tự hủy và Admin hủy
    await createSeedBooking({
      userId: user01Id,
      staffId: null,
      showtime: futureScheduledShowtimes[0],
      seatCount: 2,
      status: 'PENDING',
      source: 'ONLINE',
      method: 'MOMO',
      withConcession: true,
      checkedIn: false,
      createdAt: new Date(Date.now() - 2 * 60000),
      expiredAt: new Date(Date.now() + 4 * 3600000),
    });
    await createSeedBooking({
      userId: activeCustomers[1].id,
      staffId: null,
      showtime: futureScheduledShowtimes[1],
      seatCount: 1,
      status: 'PENDING',
      source: 'ONLINE',
      method: 'VNPAY',
      withConcession: false,
      checkedIn: false,
      createdAt: new Date(Date.now() - 3 * 60000),
      expiredAt: new Date(Date.now() + 4 * 3600000),
    });
    await createSeedBooking({
      userId: activeCustomers[2].id,
      staffId: null,
      showtime: futureScheduledShowtimes[2],
      seatCount: 2,
      status: 'PENDING',
      source: 'ONLINE',
      method: 'PAYPAL',
      withConcession: false,
      checkedIn: false,
      createdAt: new Date(Date.now() - 4 * 60000),
      expiredAt: new Date(Date.now() + 4 * 3600000),
    });

    // 10d. 3 đơn CANCELLED & 3 đơn EXPIRED để đầy đủ ngữ cảnh lịch sử đơn
    for (let i = 0; i < 3; i++) {
      const cust =
        i === 0
          ? user01Id
          : activeCustomers[(i + 2) % activeCustomers.length].id;
      await createSeedBooking({
        userId: cust,
        staffId: null,
        showtime: futureScheduledShowtimes[3 + i],
        seatCount: 1,
        status: 'CANCELLED',
        source: 'ONLINE',
        method: 'MOMO',
        withConcession: false,
        checkedIn: false,
        createdAt: new Date(Date.now() - (2 + i) * 86400000),
      });
      await createSeedBooking({
        userId: activeCustomers[(i + 4) % activeCustomers.length].id,
        staffId: null,
        showtime: futureScheduledShowtimes[6 + i],
        seatCount: 1,
        status: 'EXPIRED',
        source: 'ONLINE',
        method: 'VNPAY',
        withConcession: false,
        checkedIn: false,
        createdAt: new Date(Date.now() - (3 + i) * 86400000),
        expiredAt: new Date(Date.now() - (3 + i) * 86400000 + 15 * 60000),
      });
    }

    // 11. Tạo 20 thông báo thực tế (gồm 5 thông báo cho user01: 3 chưa đọc + 2 đã đọc)
    const notificationsSeed = [
      {
        userId: user01Id,
        subject: 'Đặt vé thành công — Vé QR đã sẵn sàng',
        content:
          'Đơn đặt vé cho suất chiếu hôm nay đã được xác nhận thanh toán. Mở mục Vé của tôi để xuất trình mã QR tại cổng soát vé.',
        type: 'TICKET_CONFIRM',
        link: '/account/tickets',
        isRead: false,
        hoursAgo: 1,
      },
      {
        userId: user01Id,
        subject: 'Nhắc lịch chiếu phim hôm nay',
        content:
          'Suất chiếu của bạn sắp mở cửa đón khách tại CinePulse Vincom Đồng Khởi. Vui lòng có mặt trước giờ chiếu 15 phút.',
        type: 'SHOWTIME_REMINDER',
        link: '/account/tickets',
        isRead: false,
        hoursAgo: 2,
      },
      {
        userId: user01Id,
        subject: 'Ưu đãi thành viên tháng này: Nhập mã CINEPULSE20',
        content:
          'Giảm ngay 20% cho lần đặt vé tiếp theo trên toàn hệ thống rạp CinePulse.',
        type: 'PROMOTION',
        link: '/promotions',
        isRead: false,
        hoursAgo: 6,
      },
      {
        userId: user01Id,
        subject: 'Cộng điểm tích lũy thành công',
        content:
          'Tài khoản của bạn đã được cộng thêm điểm thưởng từ đơn đặt vé vừa hoàn tất.',
        type: 'ACCOUNT',
        link: '/account/profile',
        isRead: true,
        hoursAgo: 48,
      },
      {
        userId: user01Id,
        subject: 'Chào mừng đến với hệ thống CinePulse',
        content:
          'Cảm ơn bạn đã đăng ký tài khoản thành viên. Tích lũy 10% giá trị mỗi đơn hàng để đổi ưu đãi lên đến 20%.',
        type: 'SYSTEM',
        link: '/movies',
        isRead: true,
        hoursAgo: 240,
      },
    ];

    for (let i = 0; i < 15; i++) {
      const cust = activeCustomers[(i + 1) % activeCustomers.length];
      notificationsSeed.push({
        userId: cust.id,
        subject:
          i % 2 === 0
            ? 'Xác nhận đặt vé thành công'
            : 'Ưu đãi vé xem phim cuối tuần',
        content:
          i % 2 === 0
            ? 'Vé điện tử kèm mã QR đã được gửi tới tài khoản và hộp thư của bạn.'
            : 'Nhập mã GIAM30K để giảm 30.000₫ cho mọi đơn đặt vé trực tuyến.',
        type: i % 2 === 0 ? 'TICKET_CONFIRM' : 'PROMOTION',
        link: i % 2 === 0 ? '/account/bookings' : '/promotions',
        isRead: i % 3 === 0,
        hoursAgo: 4 + i * 5,
      });
    }

    const nVals: unknown[] = [];
    const nPhs: string[] = [];
    notificationsSeed.forEach((n, idx) => {
      const createdAt = new Date(Date.now() - n.hoursAgo * 3600000);
      const base = idx * 8;
      nPhs.push(
        `($${base + 1}, $${base + 2}, $${base + 3}, $${base + 4}, $${base + 5}, true, $${base + 6}, $${base + 7}, $${base + 8}, $${base + 6})`,
      );
      nVals.push(
        n.userId,
        n.subject,
        n.content,
        n.type,
        n.link,
        createdAt,
        n.isRead,
        n.isRead ? createdAt : null,
      );
    });
    await queryRunner.query(
      `INSERT INTO "notifications" ("userId", "subject", "content", "type", "link", "isSent", "sentAt", "isRead", "readAt", "createdAt")
       VALUES ${nPhs.join(', ')}`,
      nVals,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `TRUNCATE TABLE "notifications", "booking_concessions", "tickets", "seat_holds", "payments", "bookings", "showtimes", "promotions", "concession_products", "movies", "ticket_prices", "seats", "rooms", "cinemas", "users" RESTART IDENTITY CASCADE`,
    );
  }
}
