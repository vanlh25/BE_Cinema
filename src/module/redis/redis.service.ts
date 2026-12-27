import type { SeatOwner } from '../../core/security/guest/booking-actor';
import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Redis, { ChainableCommander } from 'ioredis';
import { ENV_VARS } from '../../constants/env.constants';

export interface IHoldSeatsAtomicResult {
  acquired: boolean;
  conflictedSeatIds: number[];
}

// Khoảng thời gian token cũ còn dùng được sau khi đã cấp token mới
const ROTATED_REFRESH_GRACE_SECONDS = 30;
const DEFAULT_SEAT_HOLD_TTL_SECONDS = 300;
const SCAN_BATCH_COUNT = 100;
const REDIS_CONNECT_TIMEOUT_MS = 5000;
// Đã gửi lệnh mà quá thời gian này không nhận được gì thì coi như kết nối đã chết
const REDIS_SOCKET_TIMEOUT_MS = 4000;
// Phải dài hơn thời gian chờ của socket để lệnh còn kịp gửi lại sau khi nối lại
const REDIS_COMMAND_TIMEOUT_MS = 8000;

// Lua script giữ nhiều ghế all-or-nothing: thành công nếu mọi ghế đang trống hoặc đã thuộc cùng owner
const HOLD_SEATS_ATOMIC_LUA = `
  local owner = ARGV[1]
  local ttl = tonumber(ARGV[2])
  local conflicts = {}
  for i = 1, #KEYS do
    local current = redis.call('GET', KEYS[i])
    if current and current ~= owner then
      table.insert(conflicts, i)
    end
  end
  if #conflicts > 0 then
    return conflicts
  end
  for i = 1, #KEYS do
    redis.call('SET', KEYS[i], owner, 'EX', ttl)
  end
  return {}
`;

// Lua script nhả nhiều ghế có kiểm tra chủ sở hữu để không xóa nhầm lock của người khác
const RELEASE_SEATS_BY_OWNER_LUA = `
  local owner = ARGV[1]
  local released = 0
  for i = 1, #KEYS do
    local current = redis.call('GET', KEYS[i])
    if current == owner then
      redis.call('DEL', KEYS[i])
      released = released + 1
    end
  end
  return released
`;

// Lua script gia hạn TTL chỉ cho các ghế hiện đang thuộc đúng chủ sở hữu
const EXTEND_SEATS_TTL_BY_OWNER_LUA = `
  local owner = ARGV[1]
  local ttl = tonumber(ARGV[2])
  local updated = 0
  for i = 1, #KEYS do
    local current = redis.call('GET', KEYS[i])
    if current == owner then
      redis.call('EXPIRE', KEYS[i], ttl)
      updated = updated + 1
    end
  end
  return updated
`;

// Lua script đổi chủ khóa ghế, kiểm tra hết rồi mới đổi để không chuyển dở dang.
// Ghế đã thuộc chủ mới vẫn hợp lệ vì lệnh có thể được gửi lại sau khi mất kết nối
const TRANSFER_SEATS_LUA = `
  for i = 1, #KEYS do
    local current = redis.call('GET', KEYS[i])
    if current ~= ARGV[1] and current ~= ARGV[2] then
      return 0
    end
  end
  for i = 1, #KEYS do
    local ttl = redis.call('PTTL', KEYS[i])
    if ttl > 0 then
      redis.call('SET', KEYS[i], ARGV[2], 'PX', ttl)
    end
  end
  return 1
`;

// Lua script giải phóng distributed lock an toàn theo đúng token đã khóa
const RELEASE_LOCK_LUA = `
  if redis.call('GET', KEYS[1]) == ARGV[1] then
    return redis.call('DEL', KEYS[1])
  end
  return 0
`;

// Lua script tăng bộ đếm thử sai OTP và tự động gán TTL ở lần đầu tiên
const INCREMENT_WITH_TTL_LUA = `
  local count = redis.call('INCR', KEYS[1])
  if count == 1 then
    redis.call('EXPIRE', KEYS[1], tonumber(ARGV[1]))
  end
  return count
`;

@Injectable()
export class RedisService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(RedisService.name);
  private client: Redis;

  constructor(private readonly config: ConfigService) {}

  onModuleInit(): void {
    const host = this.config.get<string>(ENV_VARS.REDIS_HOST, 'localhost');
    const port = Number(this.config.get<string>(ENV_VARS.REDIS_PORT)) || 6379;
    const db = Number(this.config.get<string>(ENV_VARS.REDIS_DB)) || 0;
    const redisTlsEnv = this.config.get<string>(ENV_VARS.REDIS_TLS);

    // Ưu tiên cờ REDIS_TLS tường minh; chỉ fallback tự bật TLS khi chạy host cloud ngoài local nếu chưa khai báo
    const isTlsEnabled =
      redisTlsEnv !== undefined
        ? redisTlsEnv.toLowerCase() === 'true'
        : host !== 'localhost' && host !== '127.0.0.1';

    this.client = new Redis({
      host,
      port,
      username: this.config.get<string>(ENV_VARS.REDIS_USER, 'default'),
      password: this.config.get<string>(ENV_VARS.REDIS_PASS),
      db,
      lazyConnect: true,
      tls: isTlsEnabled ? {} : undefined,
      // Mạng tới Redis cloud có lúc mất gói mà không báo đóng kết nối, thiếu các hạn này thì request chờ mãi
      connectTimeout: REDIS_CONNECT_TIMEOUT_MS,
      socketTimeout: REDIS_SOCKET_TIMEOUT_MS,
      commandTimeout: REDIS_COMMAND_TIMEOUT_MS,
    });

    this.client.on('connect', () => this.logger.log('Redis connected'));
    this.client.on('error', (err: Error) =>
      this.logger.error(`Redis error: ${err.message}`, err.stack),
    );
  }

  async onModuleDestroy(): Promise<void> {
    if (this.client) {
      await this.client.quit();
    }
  }

  /**
   * Chạy pipeline và ném lỗi khi có lệnh hỏng, vì exec() chỉ trả lỗi trong mảng kết quả.
   *
   * @param pipeline Nhóm lệnh đã xếp sẵn
   * @throws Error Lỗi của lệnh hỏng đầu tiên
   */
  private async runPipeline(pipeline: ChainableCommander): Promise<void> {
    const results = await pipeline.exec();
    const failed = results?.find(([error]) => error);
    if (failed?.[0]) {
      throw failed[0];
    }
  }

  // ─── Key builders ────────────────────────────────────────────────────

  private seatHoldKey(showtimeId: number, seatId: number): string {
    return `hold:showtime:${showtimeId}:seat:${seatId}`;
  }

  private accessBlacklistKey(jti: string): string {
    return `auth:blacklist:${jti}`;
  }

  private refreshTokenKey(userId: number, jti: string): string {
    return `auth:refresh:${userId}:${jti}`;
  }

  private userRefreshSetKey(userId: number): string {
    return `auth:refresh_set:${userId}`;
  }

  private otpKey(purpose: string, normalizedEmail: string): string {
    return `auth:otp:${purpose}:${normalizedEmail}`;
  }

  private otpAttemptsKey(purpose: string, normalizedEmail: string): string {
    return `auth:otp_attempts:${purpose}:${normalizedEmail}`;
  }

  private otpCooldownKey(purpose: string, normalizedEmail: string): string {
    return `auth:otp_cooldown:${purpose}:${normalizedEmail}`;
  }

  // ─── Seat Hold Operations ────────────────────────────────────────────

  /**
   * Giữ 1 ghế đơn lẻ tạm thời bằng SET NX EX (atomic).
   *
   * @param showtimeId ID suất chiếu
   * @param seatId ID ghế cần giữ
   * @param userId ID người giữ (khách hàng hoặc nhân viên)
   * @param ttlSeconds Thời gian giữ tối đa tính bằng giây
   * @returns true nếu giữ thành công, false nếu ghế đã bị giữ
   */
  async holdSeat(
    showtimeId: number,
    seatId: number,
    userId: number,
    ttlSeconds = DEFAULT_SEAT_HOLD_TTL_SECONDS,
  ): Promise<boolean> {
    const key = this.seatHoldKey(showtimeId, seatId);
    const result = await this.client.set(
      key,
      String(userId),
      'EX',
      ttlSeconds,
      'NX',
    );
    return result === 'OK';
  }

  /**
   * Giữ nhiều ghế cùng lúc theo cơ chế all-or-nothing bằng Lua script atomic.
   * Cho phép chính chủ đang giữ ghế được gia hạn lại thời gian giữ mà không bị báo trùng.
   *
   * @param showtimeId ID suất chiếu
   * @param seatIds Danh sách ID ghế cần giữ (đã lọc trùng)
   * @param owner ID tài khoản hoặc phiên khách của người giữ ghế
   * @param ttlSeconds Thời gian giữ ghế tính bằng giây
   * @returns Kết quả giữ ghế kèm danh sách seatId bị người khác giữ (nếu thất bại)
   */
  async holdSeatsAtomic(
    showtimeId: number,
    seatIds: number[],
    owner: SeatOwner,
    ttlSeconds = DEFAULT_SEAT_HOLD_TTL_SECONDS,
  ): Promise<IHoldSeatsAtomicResult> {
    if (seatIds.length === 0) {
      return { acquired: true, conflictedSeatIds: [] };
    }

    const keys = seatIds.map((id) => this.seatHoldKey(showtimeId, id));
    // Thực thi Lua script trong 1 round-trip duy nhất để loại bỏ cửa sổ race condition giữa các ghế
    const rawConflictIndexes = (await this.client.eval(
      HOLD_SEATS_ATOMIC_LUA,
      keys.length,
      ...keys,
      String(owner),
      String(ttlSeconds),
    )) as number[];

    if (rawConflictIndexes.length > 0) {
      // Lua đánh chỉ số mảng bắt đầu từ 1 nên trừ 1 để ánh xạ về seatId tương ứng
      const conflictedSeatIds = rawConflictIndexes.map(
        (luaIndex) => seatIds[luaIndex - 1],
      );
      return { acquired: false, conflictedSeatIds };
    }

    return { acquired: true, conflictedSeatIds: [] };
  }

  /**
   * Kiểm tra người đang giữ một ghế cụ thể.
   *
   * @param showtimeId ID suất chiếu
   * @param seatId ID ghế
   * @returns ID người giữ ghế hoặc null nếu ghế trống
   */
  async getSeatHolder(
    showtimeId: number,
    seatId: number,
  ): Promise<number | null> {
    const key = this.seatHoldKey(showtimeId, seatId);
    const value = await this.client.get(key);
    return value ? Number(value) : null;
  }

  /**
   * Đọc chủ sở hữu của nhiều ghế trong 1 lệnh MGET duy nhất thay vì gọi GET lặp lại.
   *
   * @param showtimeId ID suất chiếu
   * @param seatIds Danh sách ID ghế cần kiểm tra
   * @returns Bản đồ ánh xạ seatId -> chủ đang giữ (hoặc null nếu hết hạn/trống)
   */
  async getSeatHolders(
    showtimeId: number,
    seatIds: number[],
  ): Promise<Map<number, SeatOwner | null>> {
    const holders = new Map<number, SeatOwner | null>();
    if (seatIds.length === 0) {
      return holders;
    }

    const keys = seatIds.map((id) => this.seatHoldKey(showtimeId, id));
    const values = await this.client.mget(...keys);

    seatIds.forEach((seatId, index) => {
      const rawValue = values[index];
      holders.set(seatId, this.parseSeatOwner(rawValue));
    });

    return holders;
  }

  /** Tài khoản được lưu bằng số, phiên khách lưu bằng chuỗi có tiền tố chữ. */
  private parseSeatOwner(value: string | null): SeatOwner | null {
    if (!value) {
      return null;
    }
    return /^\d+$/.test(value) ? Number(value) : value;
  }

  /**
   * Chuyển khóa ghế sang chủ mới mà giữ nguyên thời gian còn lại; sai chủ một ghế thì không chuyển ghế nào.
   *
   * @returns true khi mọi ghế đã được chuyển
   */
  async transferSeats(
    showtimeId: number,
    seatIds: number[],
    from: SeatOwner,
    to: SeatOwner,
  ): Promise<boolean> {
    const keys = seatIds.map((id) => this.seatHoldKey(showtimeId, id));
    const moved = await this.client.eval(
      TRANSFER_SEATS_LUA,
      keys.length,
      ...keys,
      String(from),
      String(to),
    );
    return Number(moved) === 1;
  }

  /**
   * Giải phóng 1 ghế trực tiếp (chỉ dùng khi hệ thống cần dọn không phụ thuộc owner).
   */
  async releaseSeat(showtimeId: number, seatId: number): Promise<void> {
    const key = this.seatHoldKey(showtimeId, seatId);
    await this.client.del(key);
  }

  /**
   * Giải phóng nhiều ghế trực tiếp.
   */
  async releaseSeats(showtimeId: number, seatIds: number[]): Promise<void> {
    if (seatIds.length === 0) return;
    const keys = seatIds.map((id) => this.seatHoldKey(showtimeId, id));
    await this.client.del(...keys);
  }

  /**
   * Giải phóng nhiều ghế chỉ khi đúng chủ sở hữu đang nắm giữ trên Redis.
   * Ngăn chặn tình huống tiến trình chậm/cron xóa nhầm lock ghế của người đến sau.
   *
   * @param showtimeId ID suất chiếu
   * @param seatIds Danh sách ghế cần giải phóng
   * @param owner ID tài khoản hoặc phiên khách của chủ sở hữu lock kỳ vọng
   * @returns Số lượng ghế thực tế đã được xóa khỏi Redis
   */
  async releaseSeatsByOwner(
    showtimeId: number,
    seatIds: number[],
    owner: SeatOwner,
  ): Promise<number> {
    if (seatIds.length === 0) {
      return 0;
    }

    const keys = seatIds.map((id) => this.seatHoldKey(showtimeId, id));
    const releasedCount = (await this.client.eval(
      RELEASE_SEATS_BY_OWNER_LUA,
      keys.length,
      ...keys,
      String(owner),
    )) as number;

    return Number(releasedCount) || 0;
  }

  /**
   * Gia hạn TTL cho các ghế thuộc đúng chủ sở hữu để đồng bộ với hạn thanh toán booking.
   *
   * @param showtimeId ID suất chiếu
   * @param seatIds Danh sách ghế cần gia hạn
   * @param owner ID tài khoản hoặc phiên khách của chủ sở hữu lock
   * @param ttlSeconds Thời hạn TTL mới tính bằng giây
   * @returns Số lượng ghế đã gia hạn thành công
   */
  async extendSeatHoldTTL(
    showtimeId: number,
    seatIds: number[],
    owner: SeatOwner,
    ttlSeconds = DEFAULT_SEAT_HOLD_TTL_SECONDS,
  ): Promise<number> {
    if (seatIds.length === 0) {
      return 0;
    }

    const keys = seatIds.map((id) => this.seatHoldKey(showtimeId, id));
    const updatedCount = (await this.client.eval(
      EXTEND_SEATS_TTL_BY_OWNER_LUA,
      keys.length,
      ...keys,
      String(owner),
      String(ttlSeconds),
    )) as number;

    return Number(updatedCount) || 0;
  }

  /**
   * Lấy danh sách seatId đang bị giữ trong 1 suất chiếu bằng SCAN an toàn.
   */
  async getHeldSeatIds(showtimeId: number): Promise<number[]> {
    const pattern = `hold:showtime:${showtimeId}:seat:*`;
    const keys: string[] = [];
    let cursor = '0';

    do {
      const [nextCursor, found] = await this.client.scan(
        cursor,
        'MATCH',
        pattern,
        'COUNT',
        SCAN_BATCH_COUNT,
      );
      cursor = nextCursor;
      keys.push(...found);
    } while (cursor !== '0');

    return keys.map((k) => Number(k.split(':seat:')[1]));
  }

  /**
   * Kiểm tra TTL còn lại của khóa giữ ghế (giây).
   */
  async getSeatHoldTTL(showtimeId: number, seatId: number): Promise<number> {
    const key = this.seatHoldKey(showtimeId, seatId);
    return this.client.ttl(key);
  }

  // ─── Auth Token Blacklist & Refresh Session Operations ───────────────

  /**
   * Đưa jti của Access Token vào blacklist trên Redis đúng bằng thời gian sống còn lại.
   */
  async blacklistAccessToken(jti: string, ttlSeconds: number): Promise<void> {
    if (!jti || ttlSeconds <= 0) {
      return;
    }
    await this.client.set(this.accessBlacklistKey(jti), '1', 'EX', ttlSeconds);
  }

  /**
   * Kiểm tra Access Token (theo jti) đã bị thu hồi hay chưa.
   */
  async isAccessTokenBlacklisted(jti: string): Promise<boolean> {
    if (!jti) {
      return false;
    }
    const result = await this.client.exists(this.accessBlacklistKey(jti));
    return result === 1;
  }

  /**
   * Lưu mã phiên Refresh Token vào Redis kèm tập hợp quản lý theo userId để hỗ trợ thu hồi hàng loạt.
   */
  async saveRefreshToken(
    userId: number,
    jti: string,
    ttlSeconds: number,
  ): Promise<void> {
    const tokenKey = this.refreshTokenKey(userId, jti);
    const setKey = this.userRefreshSetKey(userId);
    // Dùng pipeline thực thi gom để giảm độ trễ mạng tới Redis
    const pipeline = this.client.pipeline();
    pipeline.set(tokenKey, '1', 'EX', ttlSeconds);
    pipeline.sadd(setKey, jti);
    pipeline.expire(setKey, ttlSeconds);
    await this.runPipeline(pipeline);
  }

  /**
   * Kiểm tra Refresh Token còn nằm trong danh sách phiên hợp lệ trên Redis hay không.
   */
  async hasRefreshToken(userId: number, jti: string): Promise<boolean> {
    const exists = await this.client.exists(this.refreshTokenKey(userId, jti));
    return exists === 1;
  }

  /**
   * Thu hồi 1 Refresh Token cụ thể (dùng khi xoay vòng token hoặc logout 1 thiết bị).
   */
  /** Rút ngắn hạn của token vừa được thay thay vì xóa ngay, chỉ khi token còn tồn tại. */
  async expireRefreshTokenSoon(userId: number, jti: string): Promise<void> {
    // LT: token đã sắp hết hạn từ lần gọi trước thì không được kéo dài thêm
    await this.client.expire(
      this.refreshTokenKey(userId, jti),
      ROTATED_REFRESH_GRACE_SECONDS,
      'LT',
    );
  }

  async revokeRefreshToken(userId: number, jti: string): Promise<void> {
    const pipeline = this.client.pipeline();
    pipeline.del(this.refreshTokenKey(userId, jti));
    pipeline.srem(this.userRefreshSetKey(userId), jti);
    await this.runPipeline(pipeline);
  }

  /**
   * Thu hồi toàn bộ Refresh Token của 1 người dùng (khi đăng xuất, đổi mật khẩu, quên mật khẩu hoặc bị khóa).
   */
  async revokeAllUserRefreshTokens(userId: number): Promise<void> {
    const setKey = this.userRefreshSetKey(userId);
    const jtis = await this.client.smembers(setKey);
    const keysToDelete = jtis.map((jti) => this.refreshTokenKey(userId, jti));
    keysToDelete.push(setKey);
    await this.client.del(...keysToDelete);
  }

  // ─── OTP Operations (Chống brute-force & spam gửi mã) ────────────────

  async setOtp(
    purpose: string,
    normalizedEmail: string,
    otpCode: string,
    ttlSeconds: number,
  ): Promise<void> {
    const pipeline = this.client.pipeline();
    pipeline.set(
      this.otpKey(purpose, normalizedEmail),
      otpCode,
      'EX',
      ttlSeconds,
    );
    // Reset bộ đếm số lần nhập sai mỗi khi cấp mã OTP mới hợp lệ
    pipeline.del(this.otpAttemptsKey(purpose, normalizedEmail));
    await this.runPipeline(pipeline);
  }

  async getOtp(
    purpose: string,
    normalizedEmail: string,
  ): Promise<string | null> {
    return this.client.get(this.otpKey(purpose, normalizedEmail));
  }

  async deleteOtp(purpose: string, normalizedEmail: string): Promise<void> {
    await this.client.del(
      this.otpKey(purpose, normalizedEmail),
      this.otpAttemptsKey(purpose, normalizedEmail),
    );
  }

  /**
   * Tăng số lần nhập sai OTP nguyên tử để khóa mã khi vượt ngưỡng cho phép.
   */
  async incrementOtpAttempts(
    purpose: string,
    normalizedEmail: string,
    ttlSeconds: number,
  ): Promise<number> {
    const attempts = (await this.client.eval(
      INCREMENT_WITH_TTL_LUA,
      1,
      this.otpAttemptsKey(purpose, normalizedEmail),
      String(ttlSeconds),
    )) as number;
    return Number(attempts) || 0;
  }

  async isOtpCooldownActive(
    purpose: string,
    normalizedEmail: string,
  ): Promise<boolean> {
    const exists = await this.client.exists(
      this.otpCooldownKey(purpose, normalizedEmail),
    );
    return exists === 1;
  }

  async setOtpCooldown(
    purpose: string,
    normalizedEmail: string,
    cooldownSeconds: number,
  ): Promise<void> {
    await this.client.set(
      this.otpCooldownKey(purpose, normalizedEmail),
      '1',
      'EX',
      cooldownSeconds,
    );
  }

  // ─── Distributed Lock (Dùng cho Cron Jobs) ───────────────────────────

  /**
   * Khóa một tác vụ để chỉ một nơi được chạy trong cùng thời điểm.
   *
   * @param lockKey Tên khóa
   * @param token Mã riêng của lần gọi, dùng để nhận ra và mở đúng khóa của mình
   * @param ttlSeconds Thời gian khóa tự hết hạn (giây)
   * @returns true khi lần gọi này đang giữ khóa
   */
  async acquireLock(
    lockKey: string,
    token: string,
    ttlSeconds: number,
  ): Promise<boolean> {
    const result = await this.client.set(
      `lock:${lockKey}`,
      token,
      'EX',
      ttlSeconds,
      'NX',
    );
    if (result === 'OK') {
      return true;
    }
    // Lệnh SET có thể đã chạy nhưng mất phản hồi rồi được gửi lại, khi đó khóa vẫn là của lần gọi này
    return (await this.client.get(`lock:${lockKey}`)) === token;
  }

  async releaseLock(lockKey: string, token: string): Promise<void> {
    await this.client.eval(RELEASE_LOCK_LUA, 1, `lock:${lockKey}`, token);
  }

  /**
   * Tăng bộ đếm nguyên tử, TTL chỉ gán ở lần đầu nên cửa sổ không bị kéo dài.
   */
  async incrementWithTtl(key: string, ttlSeconds: number): Promise<number> {
    const count = await this.client.eval(
      INCREMENT_WITH_TTL_LUA,
      1,
      key,
      String(ttlSeconds),
    );
    return Number(count) || 0;
  }

  // ─── Generic Cache Methods ───────────────────────────────────────────

  async set(key: string, value: string, ttlSeconds?: number): Promise<void> {
    if (ttlSeconds) {
      await this.client.set(key, value, 'EX', ttlSeconds);
    } else {
      await this.client.set(key, value);
    }
  }

  async get(key: string): Promise<string | null> {
    return this.client.get(key);
  }

  async del(key: string): Promise<void> {
    await this.client.del(key);
  }

  /**
   * Gửi lệnh PING để kiểm tra kết nối Redis còn thông suốt (dùng cho Health Check).
   */
  async ping(): Promise<boolean> {
    const reply = await this.client.ping();
    return reply.toUpperCase() === 'PONG';
  }
}
