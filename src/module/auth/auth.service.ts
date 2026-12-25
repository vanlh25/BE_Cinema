import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { JwtService } from '@nestjs/jwt';
import { InjectRepository } from '@nestjs/typeorm';
import * as bcrypt from 'bcrypt';
import { randomBytes, randomInt, randomUUID } from 'crypto';
import { IsNull, Repository } from 'typeorm';
import { ENV_VARS } from '../../constants/env.constants';
import { ApiResponse } from '../../core/dto/ApiResponse.dto';
import { CustomException } from '../../core/exceptions/custom.exception';
import {
  IAuthenticatedUser,
  IJwtPayload,
} from '../../core/security/jwt/jwt-payload.interface';
import { MailService } from '../mails/mail.service';
import { ENotificationType } from '../notification/enums/notification.enum';
import { RedisService } from '../redis/redis.service';
import { Booking } from '../booking/entities/booking.entity';
import { User } from '../users/entities/user.entity';
import { EUserRole, EUserStatus } from '../users/enums/user.enum';
import { LoginDto } from './dto/login.dto';
import { SendOtpDto } from './dto/otp.dto';
import { ChangePasswordDto, ResetPasswordDto } from './dto/password.dto';
import { RegisterDto } from './dto/register.dto';
import type { IGoogleProfile } from './google-identity.service';
import { EOtpPurpose } from './enums/otp.enum';

export interface IAuthUserResponse {
  id: number;
  email: string;
  fullName: string;
  role: EUserRole;
  phone: string | null;
  status: EUserStatus;
  loyaltyPoints: number;
  cinemaId: number | null;
}

export interface IAuthResponse {
  accessToken: string;
  user: IAuthUserResponse;
}

export interface IAuthSessionResult {
  response: ApiResponse<IAuthResponse>;
  refreshToken: string;
  refreshTtlSeconds: number;
}

const BCRYPT_SALT_ROUNDS = 10;
const UNUSABLE_PASSWORD_BYTES = 32;
const OTP_TTL_SECONDS = 10 * 60;
const OTP_COOLDOWN_SECONDS = 60;
const OTP_MAX_ATTEMPTS = 5;
// Mỗi mã được thử 5 lần, nên phải giới hạn cả số mã để không dò dần ra được
const OTP_MAX_CODES_PER_HOUR = 5;
const OTP_CODE_WINDOW_SECONDS = 60 * 60;
const LOGIN_MAX_FAILURES = 10;
const LOGIN_FAILURE_WINDOW_SECONDS = 15 * 60;
// Chuỗi băm của một mật khẩu ngẫu nhiên, dùng để email không tồn tại cũng tốn thời gian so khớp như thật
const UNKNOWN_USER_HASH = bcrypt.hashSync(
  randomBytes(UNUSABLE_PASSWORD_BYTES).toString('base64url'),
  BCRYPT_SALT_ROUNDS,
);
const DEFAULT_ACCESS_TTL_SECONDS = 15 * 60;
const DEFAULT_REFRESH_TTL_SECONDS = 7 * 24 * 60 * 60;

/**
 * Chuyển chuỗi thời hạn kiểu '15m', '1h', '7d', '300s' sang số giây nguyên dương.
 */
export function parseDurationToSeconds(
  rawValue: string | undefined,
  fallbackSeconds: number,
): number {
  if (!rawValue) {
    return fallbackSeconds;
  }

  const trimmed = rawValue.trim().toLowerCase();
  if (/^\d+$/.test(trimmed)) {
    return Number(trimmed);
  }

  const match = /^(\d+)([smhd])$/.exec(trimmed);
  if (!match) {
    return fallbackSeconds;
  }

  const amount = Number(match[1]);
  const unit = match[2];
  const multipliers: Record<string, number> = {
    s: 1,
    m: 60,
    h: 3600,
    d: 86400,
  };

  return amount * (multipliers[unit] ?? 1);
}

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
    @InjectRepository(User)
    private readonly userRepository: Repository<User>,
    private readonly mailService: MailService,
    private readonly redisService: RedisService,
    private readonly eventEmitter: EventEmitter2,
  ) {}

  /**
   * Đăng nhập tài khoản, kiểm tra trạng thái khóa và cấp cặp Access + Refresh Token.
   *
   * @param loginDto Email và mật khẩu đăng nhập
   * @param ip Địa chỉ người gọi, dùng để đếm số lần nhập sai
   * @returns Phản hồi chứa accessToken/user cùng refreshToken để controller gắn vào HttpOnly Cookie
   * @throws CustomException (401) Khi sai email hoặc mật khẩu
   * @throws CustomException (403) Khi tài khoản đã bị khóa
   * @throws CustomException (429) Khi nhập sai quá nhiều lần
   */
  async login(loginDto: LoginDto, ip: string): Promise<IAuthSessionResult> {
    // Bước 1: Chuẩn hóa email về chữ thường tránh lỗi phân biệt hoa/thường trên PostgreSQL
    const normalizedEmail = this.normalizeEmail(loginDto.email);

    // SECURITY: đếm theo cặp email và IP để kẻ xấu không khóa được tài khoản của người khác từ máy của mình
    const failureKey = `auth:login_failures:${normalizedEmail}:${ip}`;
    if (Number(await this.redisService.get(failureKey)) >= LOGIN_MAX_FAILURES) {
      throw new CustomException(
        HttpStatus.TOO_MANY_REQUESTS,
        'LOGIN_LOCKED',
        'Bạn đã nhập sai quá nhiều lần. Hãy thử lại sau 15 phút hoặc đặt lại mật khẩu.',
      );
    }

    // Bước 2: Đọc thông tin người dùng kèm password và tokenVersion đang ẩn mặc định
    const user = await this.userRepository
      .createQueryBuilder('user')
      .select([
        'user.id',
        'user.email',
        'user.password',
        'user.role',
        'user.fullName',
        'user.tokenVersion',
        'user.phone',
        'user.status',
        'user.loyaltyPoints',
        'user.cinemaId',
      ])
      .where('user.email = :email', { email: normalizedEmail })
      .getOne();

    const isPasswordValid = await bcrypt.compare(
      loginDto.password,
      user?.password ?? UNKNOWN_USER_HASH,
    );
    if (!user || !isPasswordValid) {
      await this.redisService.incrementWithTtl(
        failureKey,
        LOGIN_FAILURE_WINDOW_SECONDS,
      );
      throw new CustomException(
        HttpStatus.UNAUTHORIZED,
        'AUTH_FAILED',
        'Tài khoản hoặc mật khẩu không đúng',
      );
    }

    await this.redisService.del(failureKey);

    // Bước 3: Chặn tài khoản đã bị quản trị viên khóa ngay tại cổng đăng nhập
    if (user.status === EUserStatus.BLOCKED) {
      throw new CustomException(
        HttpStatus.FORBIDDEN,
        'ACCOUNT_BLOCKED',
        'Tài khoản của bạn đã bị khóa, vui lòng liên hệ quản trị viên',
      );
    }

    // Bước 4: Ký cặp token mới và lưu phiên Refresh Token lên Redis
    const { accessToken, refreshToken, refreshTtlSeconds } =
      await this.issueTokenPair(user);

    return {
      response: new ApiResponse(true, 'Đăng nhập thành công', {
        accessToken,
        user: this.toAuthUserResponse(user),
      }),
      refreshToken,
      refreshTtlSeconds,
    };
  }

  /**
   * Đăng nhập bằng Google. Chưa có tài khoản thì tạo mới, đã có tài khoản cùng email thì liên kết.
   *
   * @param profile Thông tin đã được GoogleIdentityService xác minh chữ ký và chủ email
   * @throws CustomException (403) Khi tài khoản đã bị khóa
   * @throws CustomException (409) Khi email này đã gắn với một tài khoản Google khác
   */
  async loginWithGoogle(profile: IGoogleProfile): Promise<IAuthSessionResult> {
    // Bước 1: Tìm theo mã Google trước vì email của tài khoản Google có thể đổi
    const user =
      (await this.findGoogleUser({ googleId: profile.googleId })) ??
      (await this.findGoogleUser({ email: profile.email }));

    if (user?.status === EUserStatus.BLOCKED) {
      throw new CustomException(
        HttpStatus.FORBIDDEN,
        'ACCOUNT_BLOCKED',
        'Tài khoản của bạn đã bị khóa, vui lòng liên hệ quản trị viên',
      );
    }
    if (user?.googleId && user.googleId !== profile.googleId) {
      throw new CustomException(
        HttpStatus.CONFLICT,
        'GOOGLE_ACCOUNT_MISMATCH',
        'Email này đã liên kết với một tài khoản Google khác',
      );
    }

    // Bước 2: Tài khoản cũ thì liên kết, người mới thì tạo và nhập các vé đã mua bằng email này
    if (user && !user.googleId) {
      await this.userRepository.update(
        { id: user.id },
        { googleId: profile.googleId },
      );
    }
    const account = user ?? (await this.createGoogleUser(profile));

    // Bước 3: Cấp phiên giống đăng nhập bằng mật khẩu
    const { accessToken, refreshToken, refreshTtlSeconds } =
      await this.issueTokenPair(account);
    return {
      response: new ApiResponse(true, 'Đăng nhập thành công', {
        accessToken,
        user: this.toAuthUserResponse(account),
      }),
      refreshToken,
      refreshTtlSeconds,
    };
  }

  private findGoogleUser(
    where: { googleId: string } | { email: string },
  ): Promise<User | null> {
    const [[column, value]] = Object.entries(where);
    return this.userRepository
      .createQueryBuilder('user')
      .addSelect(['user.googleId', 'user.tokenVersion'])
      .where(`user.${column} = :value`, { value })
      .getOne();
  }

  private async createGoogleUser(profile: IGoogleProfile): Promise<User> {
    // SECURITY: mật khẩu ngẫu nhiên không lưu ở đâu; khách muốn dùng mật khẩu thì qua "Quên mật khẩu"
    const password = await bcrypt.hash(
      randomBytes(UNUSABLE_PASSWORD_BYTES).toString('base64url'),
      BCRYPT_SALT_ROUNDS,
    );
    const user = await this.saveUserWithGuestOrders(
      this.userRepository.create({
        email: profile.email,
        fullName: profile.fullName,
        googleId: profile.googleId,
        password,
        role: EUserRole.CUSTOMER,
        status: EUserStatus.ACTIVE,
        tokenVersion: 0,
        loyaltyPoints: 0,
      }),
    );
    this.welcome(user.id);
    return user;
  }

  private welcome(userId: number): void {
    this.eventEmitter.emit('notification.create', {
      userId,
      subject: 'Chào mừng bạn đến với Cinema Booking',
      content:
        'Cảm ơn bạn đã đăng ký tài khoản. Chúc bạn có những trải nghiệm xem phim tuyệt vời!',
      type: ENotificationType.SYSTEM,
      link: '/profile',
    });
  }

  /**
   * Lưu tài khoản mới và nhập các vé đã mua bằng cùng email khi chưa có tài khoản.
   * Chỉ gọi sau khi OTP xác nhận đúng chủ email; vé cũ không được cộng điểm.
   */
  private saveUserWithGuestOrders(newUser: User): Promise<User> {
    return this.userRepository.manager.transaction(async (manager) => {
      const user = await manager.save(User, newUser);
      await manager.update(
        Booking,
        { guestEmail: user.email, userId: IsNull() },
        { userId: user.id },
      );
      return user;
    });
  }

  /**
   * Đăng ký tài khoản khách hàng mới sau khi xác thực mã OTP lưu trên Redis.
   *
   * @param registerDto Thông tin email, mã OTP và mật khẩu đăng ký
   * @returns Phiên đăng nhập mới (Access Token + Refresh Token Cookie)
   * @throws CustomException (400) Khi OTP sai/hết hạn/quá số lần thử hoặc email đã tồn tại
   */
  async register(registerDto: RegisterDto): Promise<IAuthSessionResult> {
    // Bước 1: Chuẩn hóa email và xác nhận mật khẩu trùng khớp
    const normalizedEmail = this.normalizeEmail(registerDto.email);
    if (registerDto.password !== registerDto.confirmPassword) {
      throw new CustomException(
        HttpStatus.BAD_REQUEST,
        'VALIDATION_FAILED',
        'Mật khẩu xác nhận không khớp',
      );
    }

    // Bước 2: Xác thực OTP trên Redis (có kiểm soát số lần nhập sai) và xóa OTP sau khi khớp
    await this.verifyAndConsumeOtp(
      EOtpPurpose.REGISTER,
      normalizedEmail,
      registerDto.otp,
    );

    // Bước 3: Kiểm tra email chưa bị đăng ký trước khi mã hóa mật khẩu và tạo tài khoản
    const existingUser = await this.userRepository.findOne({
      where: { email: normalizedEmail },
    });
    if (existingUser) {
      throw new CustomException(
        HttpStatus.BAD_REQUEST,
        'USER_EXISTS',
        'Email đã được sử dụng',
      );
    }

    const hashedPassword = await bcrypt.hash(
      registerDto.password,
      BCRYPT_SALT_ROUNDS,
    );
    const newUser = this.userRepository.create({
      email: normalizedEmail,
      password: hashedPassword,
      fullName: registerDto.fullName,
      role: EUserRole.CUSTOMER,
      status: EUserStatus.ACTIVE,
      tokenVersion: 0,
    });
    const savedUser = await this.saveUserWithGuestOrders(newUser);

    // Bước 4: Cấp cặp token mới nhất quán với luồng login và phát thông báo chào mừng
    const { accessToken, refreshToken, refreshTtlSeconds } =
      await this.issueTokenPair(savedUser);

    this.welcome(savedUser.id);

    return {
      response: new ApiResponse(true, 'Đăng ký thành công', {
        accessToken,
        user: this.toAuthUserResponse(savedUser),
      }),
      refreshToken,
      refreshTtlSeconds,
    };
  }

  /**
   * Tạo mã OTP 6 chữ số an toàn bằng crypto.randomInt, lưu Redis kèm cooldown chống spam và gửi email.
   *
   * @param dto Email người nhận và mục đích (REGISTER / FORGOT_PASSWORD)
   * @returns Phản hồi thành công sau khi gửi email OTP
   * @throws CustomException (400/429/500) Khi email không hợp lệ, đang trong cooldown hoặc gửi mail lỗi
   */
  async sendOtp(dto: SendOtpDto): Promise<ApiResponse<null>> {
    const normalizedEmail = this.normalizeEmail(dto.email);

    // Bước 1: Chặn gửi lặp OTP quá nhanh trong khoảng cooldown 60 giây
    const isCoolingDown = await this.redisService.isOtpCooldownActive(
      dto.purpose,
      normalizedEmail,
    );
    if (isCoolingDown) {
      throw new CustomException(
        HttpStatus.TOO_MANY_REQUESTS,
        'OTP_COOLDOWN',
        `Vui lòng chờ ${OTP_COOLDOWN_SECONDS} giây trước khi yêu cầu mã OTP mới`,
      );
    }

    const codesInHour = await this.redisService.incrementWithTtl(
      `auth:otp_codes:${dto.purpose}:${normalizedEmail}`,
      OTP_CODE_WINDOW_SECONDS,
    );
    if (codesInHour > OTP_MAX_CODES_PER_HOUR) {
      throw new CustomException(
        HttpStatus.TOO_MANY_REQUESTS,
        'OTP_LIMIT',
        'Bạn đã yêu cầu quá nhiều mã. Hãy thử lại sau 1 giờ.',
      );
    }

    // Bước 2: Kiểm tra điều kiện email TRƯỚC khi ghi đè OTP lên Redis để tránh kẻ xấu phá mã người khác
    const existingUser = await this.userRepository.findOne({
      where: { email: normalizedEmail },
    });

    if (dto.purpose === EOtpPurpose.REGISTER && existingUser) {
      throw new CustomException(
        HttpStatus.BAD_REQUEST,
        'EMAIL_EXISTS',
        'Email đã được sử dụng',
      );
    }

    if (dto.purpose === EOtpPurpose.FORGOT_PASSWORD) {
      return this.sendResetOtp(
        normalizedEmail,
        existingUser?.status === EUserStatus.ACTIVE,
      );
    }

    // Bước 3: Sinh mã 6 chữ số an toàn mật mã, lưu Redis theo từng mục đích và gửi email
    const generatedOtp = this.generateOtp();
    await this.redisService.setOtp(
      dto.purpose,
      normalizedEmail,
      generatedOtp,
      OTP_TTL_SECONDS,
    );

    try {
      await this.mailService.sendOtpEmail(
        normalizedEmail,
        generatedOtp,
        'Mã OTP đăng ký tài khoản - Cinema Booking',
        'Xác thực đăng ký tài khoản',
        OTP_TTL_SECONDS / 60,
      );
      await this.redisService.setOtpCooldown(
        dto.purpose,
        normalizedEmail,
        OTP_COOLDOWN_SECONDS,
      );
    } catch (error) {
      // Xóa OTP vừa lưu nếu SMTP gửi thất bại để người dùng có thể yêu cầu lại ngay
      await this.redisService.deleteOtp(dto.purpose, normalizedEmail);
      this.logger.error(
        `Gửi email OTP thất bại cho ${normalizedEmail}`,
        error instanceof Error ? error.stack : undefined,
      );
      throw new CustomException(
        HttpStatus.INTERNAL_SERVER_ERROR,
        'MAIL_ERROR',
        'Không thể gửi email OTP, vui lòng thử lại sau',
      );
    }

    return new ApiResponse(true, 'Gửi OTP thành công', null);
  }

  /**
   * Cấp mã đặt lại mật khẩu mà không để lộ email có tài khoản hay không.
   *
   * SECURITY: email lạ hoặc bị khóa vẫn được lưu một mã không gửi đi, nên câu trả lời, thời gian chờ
   * và cả lỗi nhập sai mã ở bước sau đều giống hệt tài khoản thật.
   */
  private async sendResetOtp(
    normalizedEmail: string,
    canReset: boolean,
  ): Promise<ApiResponse<null>> {
    const otp = this.generateOtp();
    await this.redisService.setOtp(
      EOtpPurpose.FORGOT_PASSWORD,
      normalizedEmail,
      otp,
      OTP_TTL_SECONDS,
    );
    await this.redisService.setOtpCooldown(
      EOtpPurpose.FORGOT_PASSWORD,
      normalizedEmail,
      OTP_COOLDOWN_SECONDS,
    );

    if (canReset) {
      // Không chờ gửi xong vì thời gian gửi email sẽ cho biết tài khoản có thật
      void this.mailService
        .sendOtpEmail(
          normalizedEmail,
          otp,
          'Mã OTP đặt lại mật khẩu - Cinema Booking',
          'Xác thực đặt lại mật khẩu',
          OTP_TTL_SECONDS / 60,
        )
        .catch((error: unknown) =>
          this.logger.error(
            'Gửi email đặt lại mật khẩu thất bại',
            error instanceof Error ? error.stack : undefined,
          ),
        );
    }

    return new ApiResponse(
      true,
      'Nếu email đã có tài khoản, mã xác nhận sẽ được gửi tới hộp thư',
      null,
    );
  }

  private generateOtp(): string {
    return String(randomInt(100000, 1000000));
  }

  /**
   * Xoay vòng Refresh Token (rotation) từ HttpOnly Cookie để cấp cặp token mới an toàn.
   *
   * @param refreshToken Chuỗi Refresh Token đọc từ Cookie
   * @returns Cặp Access Token + Refresh Token mới
   * @throws CustomException (401/403) Khi Refresh Token không hợp lệ, đã thu hồi hoặc tài khoản bị khóa
   */
  async refreshTokens(
    refreshToken: string | undefined,
  ): Promise<IAuthSessionResult> {
    if (!refreshToken) {
      throw new CustomException(
        HttpStatus.UNAUTHORIZED,
        'MISSING_REFRESH_TOKEN',
        'Phiên làm việc đã hết hạn, vui lòng đăng nhập lại',
      );
    }

    // Bước 1: Giải mã và xác minh chữ ký Refresh Token bằng JWT_REFRESH_SECRET
    const refreshSecret = this.getRefreshSecret();
    let payload: IJwtPayload;
    try {
      payload = await this.jwtService.verifyAsync<IJwtPayload>(refreshToken, {
        secret: refreshSecret,
      });
    } catch {
      throw new CustomException(
        HttpStatus.UNAUTHORIZED,
        'INVALID_REFRESH_TOKEN',
        'Phiên làm việc không hợp lệ hoặc đã hết hạn',
      );
    }

    if (!payload.userId || !payload.jti || payload.tokenType !== 'refresh') {
      throw new CustomException(
        HttpStatus.UNAUTHORIZED,
        'INVALID_REFRESH_TOKEN',
        'Refresh token không hợp lệ',
      );
    }

    // Bước 2: Đối chiếu Refresh Token còn tồn tại trong whitelist trên Redis hay không
    const isTokenActive = await this.redisService.hasRefreshToken(
      payload.userId,
      payload.jti,
    );
    if (!isTokenActive) {
      throw new CustomException(
        HttpStatus.UNAUTHORIZED,
        'REFRESH_TOKEN_REVOKED',
        'Phiên làm việc đã bị thu hồi, vui lòng đăng nhập lại',
      );
    }

    // Bước 3: Kiểm tra tài khoản trong PostgreSQL vẫn khớp tokenVersion và không bị khóa
    const user = await this.userRepository
      .createQueryBuilder('user')
      .select([
        'user.id',
        'user.email',
        'user.role',
        'user.fullName',
        'user.tokenVersion',
        'user.phone',
        'user.status',
        'user.loyaltyPoints',
        'user.cinemaId',
      ])
      .where('user.id = :id', { id: payload.userId })
      .getOne();

    if (!user || user.tokenVersion !== payload.version) {
      await this.redisService.revokeRefreshToken(payload.userId, payload.jti);
      throw new CustomException(
        HttpStatus.UNAUTHORIZED,
        'SESSION_EXPIRED',
        'Phiên đăng nhập đã hết hạn, vui lòng đăng nhập lại',
      );
    }

    if (user.status === EUserStatus.BLOCKED) {
      await this.redisService.revokeAllUserRefreshTokens(user.id);
      throw new CustomException(
        HttpStatus.FORBIDDEN,
        'ACCOUNT_BLOCKED',
        'Tài khoản của bạn đã bị khóa, vui lòng liên hệ quản trị viên',
      );
    }

    // Bước 4: Cấp cặp token mới; token cũ còn dùng được thêm ít giây vì mạng có thể rớt trước khi
    // trình duyệt nhận được token mới, hoặc hai tab cùng làm mới phiên một lúc
    await this.redisService.expireRefreshTokenSoon(user.id, payload.jti);
    const {
      accessToken,
      refreshToken: newRefreshToken,
      refreshTtlSeconds,
    } = await this.issueTokenPair(user);

    return {
      response: new ApiResponse(true, 'Làm mới phiên đăng nhập thành công', {
        accessToken,
        user: this.toAuthUserResponse(user),
      }),
      refreshToken: newRefreshToken,
      refreshTtlSeconds,
    };
  }

  /**
   * Đặt lại mật khẩu qua mã OTP và tự động thu hồi toàn bộ phiên đăng nhập cũ.
   *
   * @param dto Email, mã OTP và mật khẩu mới
   * @returns Phản hồi đặt lại mật khẩu thành công
   */
  async forgotPassword(dto: ResetPasswordDto): Promise<ApiResponse<null>> {
    const normalizedEmail = this.normalizeEmail(dto.email);

    // Bước 1: Kiểm tra OTP quên mật khẩu trên Redis và tiêu thụ ngay sau khi hợp lệ
    await this.verifyAndConsumeOtp(
      EOtpPurpose.FORGOT_PASSWORD,
      normalizedEmail,
      dto.otp,
    );

    // Bước 2: Tìm tài khoản và đảm bảo tài khoản còn tồn tại, chưa bị khóa
    const user = await this.userRepository
      .createQueryBuilder('user')
      .select(['user.id', 'user.status', 'user.tokenVersion'])
      .where('user.email = :email', { email: normalizedEmail })
      .getOne();

    if (!user) {
      throw new CustomException(
        HttpStatus.NOT_FOUND,
        'USER_NOT_FOUND',
        'Không tìm thấy tài khoản tương ứng',
      );
    }

    if (user.status === EUserStatus.BLOCKED) {
      throw new CustomException(
        HttpStatus.FORBIDDEN,
        'ACCOUNT_BLOCKED',
        'Tài khoản đã bị khóa, không thể đặt lại mật khẩu',
      );
    }

    // Bước 3: Cập nhật mật khẩu mới, tăng tokenVersion và thu hồi toàn bộ Refresh Token trên Redis
    const hashedPassword = await bcrypt.hash(
      dto.newPassword,
      BCRYPT_SALT_ROUNDS,
    );
    await this.userRepository.update(
      { id: user.id },
      {
        password: hashedPassword,
        tokenVersion: user.tokenVersion + 1,
      },
    );
    await this.redisService.revokeAllUserRefreshTokens(user.id);

    this.eventEmitter.emit('notification.create', {
      userId: user.id,
      subject: 'Đặt lại mật khẩu thành công',
      content:
        'Mật khẩu của bạn vừa được đặt lại thành công. Toàn bộ phiên cũ đã được đăng xuất.',
      type: ENotificationType.ACCOUNT,
    });

    return new ApiResponse(true, 'Đặt lại mật khẩu thành công', null);
  }

  /**
   * Đổi mật khẩu cho người dùng đang đăng nhập và thu hồi toàn bộ token cũ trên Redis + DB.
   *
   * @param currentUser Thông tin phiên hiện tại lấy từ JWT
   * @param dto Mật khẩu cũ và mật khẩu mới
   * @returns Phản hồi đổi mật khẩu thành công
   */
  async changePassword(
    currentUser: IAuthenticatedUser,
    dto: ChangePasswordDto,
  ): Promise<ApiResponse<null>> {
    if (dto.newPassword !== dto.confirmPassword) {
      throw new CustomException(
        HttpStatus.BAD_REQUEST,
        'VALIDATION_FAILED',
        'Mật khẩu xác nhận không khớp',
      );
    }

    if (dto.oldPassword === dto.newPassword) {
      throw new CustomException(
        HttpStatus.BAD_REQUEST,
        'VALIDATION_FAILED',
        'Mật khẩu mới phải khác mật khẩu cũ',
      );
    }

    // Bước 1: Đọc mật khẩu hiện tại và tokenVersion từ PostgreSQL
    const user = await this.userRepository
      .createQueryBuilder('user')
      .select(['user.id', 'user.password', 'user.tokenVersion'])
      .where('user.id = :id', { id: currentUser.id })
      .getOne();

    if (!user) {
      throw new CustomException(
        HttpStatus.NOT_FOUND,
        'USER_NOT_FOUND',
        'Không tìm thấy người dùng',
      );
    }

    const isOldPasswordValid = await bcrypt.compare(
      dto.oldPassword,
      user.password,
    );
    if (!isOldPasswordValid) {
      throw new CustomException(
        HttpStatus.BAD_REQUEST,
        'PASSWORD_INVALID',
        'Mật khẩu cũ không đúng',
      );
    }

    // Bước 2: Lưu mật khẩu mới, tăng tokenVersion và blacklist token hiện tại + xóa mọi Refresh Token
    const hashedPassword = await bcrypt.hash(
      dto.newPassword,
      BCRYPT_SALT_ROUNDS,
    );
    await this.userRepository.update(
      { id: user.id },
      {
        password: hashedPassword,
        tokenVersion: user.tokenVersion + 1,
      },
    );
    await this.revokeActiveSession(currentUser);

    this.eventEmitter.emit('notification.create', {
      userId: user.id,
      subject: 'Đổi mật khẩu thành công',
      content:
        'Mật khẩu của bạn đã được thay đổi. Vui lòng đăng nhập lại bằng mật khẩu mới.',
      type: ENotificationType.ACCOUNT,
      link: '/profile',
    });

    return new ApiResponse(true, 'Đổi mật khẩu thành công', null);
  }

  /**
   * Đăng xuất đúng thiết bị đang dùng, các thiết bị khác của tài khoản vẫn đăng nhập.
   *
   * @param currentUser Thông tin phiên hiện tại từ JWT
   * @param refreshToken Refresh Token trong cookie của thiết bị này
   * @returns Phản hồi đăng xuất thành công
   */
  async logout(
    currentUser: IAuthenticatedUser,
    refreshToken?: string,
  ): Promise<ApiResponse<null>> {
    await this.blacklistCurrentAccessToken(currentUser);
    const refreshJti = await this.readOwnRefreshJti(
      currentUser.id,
      refreshToken,
    );
    if (refreshJti) {
      await this.redisService.revokeRefreshToken(currentUser.id, refreshJti);
    }
    return new ApiResponse(true, 'Đăng xuất thành công', null);
  }

  // ─── Private Helpers ─────────────────────────────────────────────────

  private normalizeEmail(email: string): string {
    return email.trim().toLowerCase();
  }

  private getAccessTtlSeconds(): number {
    return parseDurationToSeconds(
      this.configService.get<string>(ENV_VARS.JWT_ACCESS_EXPIRES_IN),
      DEFAULT_ACCESS_TTL_SECONDS,
    );
  }

  private getRefreshTtlSeconds(): number {
    return parseDurationToSeconds(
      this.configService.get<string>(ENV_VARS.JWT_REFRESH_EXPIRES_IN),
      DEFAULT_REFRESH_TTL_SECONDS,
    );
  }

  private getRefreshSecret(): string {
    const secret = this.configService.get<string>(ENV_VARS.JWT_REFRESH_SECRET);
    if (!secret) {
      throw new CustomException(
        HttpStatus.INTERNAL_SERVER_ERROR,
        'AUTH_CONFIG_ERROR',
        'Thiếu cấu hình bảo mật Refresh Token',
      );
    }
    return secret;
  }

  private async issueTokenPair(user: User): Promise<{
    accessToken: string;
    refreshToken: string;
    refreshTtlSeconds: number;
  }> {
    const accessTtlSeconds = this.getAccessTtlSeconds();
    const refreshTtlSeconds = this.getRefreshTtlSeconds();
    const accessJti = randomUUID();
    const refreshJti = randomUUID();

    const accessPayload: IJwtPayload = {
      userId: user.id,
      version: user.tokenVersion,
      jti: accessJti,
      tokenType: 'access',
    };
    const refreshPayload: IJwtPayload = {
      userId: user.id,
      version: user.tokenVersion,
      jti: refreshJti,
      tokenType: 'refresh',
    };

    const accessToken = this.jwtService.sign(accessPayload, {
      expiresIn: accessTtlSeconds,
    });
    const refreshToken = this.jwtService.sign(refreshPayload, {
      secret: this.getRefreshSecret(),
      expiresIn: refreshTtlSeconds,
    });

    await this.redisService.saveRefreshToken(
      user.id,
      refreshJti,
      refreshTtlSeconds,
    );

    return { accessToken, refreshToken, refreshTtlSeconds };
  }

  /** Thu hồi mọi phiên của tài khoản, dùng khi đổi mật khẩu. */
  private async revokeActiveSession(
    currentUser: IAuthenticatedUser,
  ): Promise<void> {
    await this.blacklistCurrentAccessToken(currentUser);
    await this.redisService.revokeAllUserRefreshTokens(currentUser.id);
  }

  private async blacklistCurrentAccessToken(
    currentUser: IAuthenticatedUser,
  ): Promise<void> {
    if (!currentUser.jti) {
      return;
    }
    const nowSeconds = Math.floor(Date.now() / 1000);
    const remainingSeconds = currentUser.tokenExp
      ? Math.max(currentUser.tokenExp - nowSeconds, 1)
      : this.getAccessTtlSeconds();
    await this.redisService.blacklistAccessToken(
      currentUser.jti,
      remainingSeconds,
    );
  }

  /** SECURITY: chỉ nhận Refresh Token có chữ ký đúng và thuộc chính người đang đăng xuất. */
  private async readOwnRefreshJti(
    userId: number,
    refreshToken: string | undefined,
  ): Promise<string | null> {
    if (!refreshToken) {
      return null;
    }
    try {
      const payload = await this.jwtService.verifyAsync<IJwtPayload>(
        refreshToken,
        { secret: this.getRefreshSecret() },
      );
      return payload.userId === userId && payload.tokenType === 'refresh'
        ? payload.jti
        : null;
    } catch {
      // Token hết hạn hoặc sai thì phiên đó cũng không còn dùng được
      return null;
    }
  }

  private async verifyAndConsumeOtp(
    purpose: EOtpPurpose,
    normalizedEmail: string,
    inputOtp: string,
  ): Promise<void> {
    const storedOtp = await this.redisService.getOtp(purpose, normalizedEmail);
    if (!storedOtp) {
      throw new CustomException(
        HttpStatus.BAD_REQUEST,
        'OTP_EXPIRED',
        'Mã OTP không tồn tại hoặc đã hết hạn',
      );
    }

    if (storedOtp !== inputOtp.trim()) {
      const attempts = await this.redisService.incrementOtpAttempts(
        purpose,
        normalizedEmail,
        OTP_TTL_SECONDS,
      );
      // Hủy mã OTP ngay lập tức khi nhập sai vượt quá 5 lần để chống brute-force
      if (attempts >= OTP_MAX_ATTEMPTS) {
        await this.redisService.deleteOtp(purpose, normalizedEmail);
        throw new CustomException(
          HttpStatus.BAD_REQUEST,
          'OTP_MAX_ATTEMPTS',
          'Bạn đã nhập sai OTP quá nhiều lần, vui lòng yêu cầu mã mới',
        );
      }

      throw new CustomException(
        HttpStatus.BAD_REQUEST,
        'OTP_INVALID',
        'Mã OTP không chính xác',
      );
    }

    await this.redisService.deleteOtp(purpose, normalizedEmail);
  }

  private toAuthUserResponse(user: User): IAuthUserResponse {
    return {
      id: user.id,
      email: user.email,
      fullName: user.fullName || '',
      role: user.role,
      phone: user.phone ?? null,
      status: user.status,
      loyaltyPoints: user.loyaltyPoints,
      cinemaId: user.cinemaId ?? null,
    };
  }
}
