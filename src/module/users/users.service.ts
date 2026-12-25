import { Cinema } from '../cinema/entities/cinema.entity';
import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { InjectRepository } from '@nestjs/typeorm';
import * as bcrypt from 'bcrypt';
import { randomBytes } from 'crypto';
import { Repository } from 'typeorm';
import { ENV_VARS } from '../../constants/env.constants';
import { ApiResponse } from '../../core/dto/ApiResponse.dto';
import { CustomException } from '../../core/exceptions/custom.exception';
import { MailService } from '../mails/mail.service';
import { ENotificationType } from '../notification/enums/notification.enum';
import { RedisService } from '../redis/redis.service';
import { toDateOnly, vietnamToday } from '../showtime/utils/vietnam-day';
import {
  CreateStaffDto,
  GetUsersQueryDto,
  UpdateProfileDto,
} from './dto/users.dto';
import { User } from './entities/user.entity';
import { EUserRole, EUserStatus } from './enums/user.enum';

export interface IUserPublicResponse {
  id: number;
  fullName: string;
  dateOfBirth: Date | null;
  gender: string | null;
  phone: string | null;
  email: string;
  role: EUserRole;
  status: EUserStatus;
  loyaltyPoints: number;
  cinemaId: number | null;
  createdAt: Date;
}

export interface ICreateStaffResponse {
  user: IUserPublicResponse;
  // false khi tài khoản đã tạo nhưng email mời không gửi được
  isInviteSent: boolean;
}

const USER_SEARCH_LIMIT = 10;
const BCRYPT_SALT_ROUNDS = 10;
const UNUSABLE_PASSWORD_BYTES = 32;

@Injectable()
export class UsersService {
  private readonly logger = new Logger(UsersService.name);

  constructor(
    @InjectRepository(User)
    private readonly userRepository: Repository<User>,
    private readonly redisService: RedisService,
    private readonly eventEmitter: EventEmitter2,
    private readonly mailService: MailService,
    private readonly configService: ConfigService,
  ) {}

  /**
   * Lấy danh sách người dùng có phân trang và hỗ trợ lọc theo vai trò, trạng thái, từ khóa.
   *
   * @param query Tham số phân trang (đã giới hạn MAX_PAGE_SIZE) và bộ lọc tùy chọn
   * @returns Danh sách người dùng đã ẩn các trường nhạy cảm kèm metadata phân trang
   */
  async getAllUsers(
    query: GetUsersQueryDto,
  ): Promise<ApiResponse<IUserPublicResponse[]>> {
    const { page, pageSize, role, status, keyword } = query;
    const skip = (page - 1) * pageSize;

    const qb = this.userRepository
      .createQueryBuilder('user')
      .orderBy('user.id', 'DESC')
      .skip(skip)
      .take(pageSize);

    if (role) {
      qb.andWhere('user.role = :role', { role });
    }

    if (status) {
      qb.andWhere('user.status = :status', { status });
    }

    if (keyword && keyword.trim().length > 0) {
      const escapedKeyword = this.escapeLikePattern(keyword.trim());
      qb.andWhere(
        `(user.email ILIKE :kw ESCAPE '\\' OR user.fullName ILIKE :kw ESCAPE '\\' OR user.phone ILIKE :kw ESCAPE '\\')`,
        { kw: `%${escapedKeyword}%` },
      );
    }

    const [users, totalItems] = await qb.getManyAndCount();
    const totalPages = Math.ceil(totalItems / pageSize);

    return new ApiResponse(
      true,
      'Lấy danh sách người dùng thành công',
      users.map((u) => this.toPublicUser(u)),
      { page, pageSize, totalItems, totalPages },
    );
  }

  /**
   * Khóa hoặc mở khóa tài khoản người dùng (chỉ Admin).
   * Khi chuyển sang BLOCKED, lập tức tăng tokenVersion và thu hồi toàn bộ Refresh Token trên Redis.
   *
   * @param targetUserId ID người dùng bị tác động
   * @param status Trạng thái mới (ACTIVE / BLOCKED)
   * @param actorId ID quản trị viên thực hiện thao tác
   * @returns Thông tin tài khoản sau khi cập nhật trạng thái
   * @throws CustomException (400) Khi quản trị viên tự khóa chính mình
   * @throws CustomException (404) Khi không tìm thấy người dùng
   */
  async updateUserStatus(
    targetUserId: number,
    status: EUserStatus,
    actorId: number,
  ): Promise<ApiResponse<IUserPublicResponse>> {
    // Bước 1: Ngăn quản trị viên tự khóa tài khoản của chính mình
    if (actorId === targetUserId && status === EUserStatus.BLOCKED) {
      throw new CustomException(
        HttpStatus.BAD_REQUEST,
        'CANNOT_BLOCK_SELF',
        'Không thể tự khóa tài khoản quản trị đang sử dụng',
      );
    }

    // Bước 2: Tải tài khoản mục tiêu kèm tokenVersion để thu hồi phiên khi cần
    const user = await this.userRepository
      .createQueryBuilder('user')
      .addSelect('user.tokenVersion')
      .where('user.id = :id', { id: targetUserId })
      .getOne();

    if (!user) {
      throw new CustomException(
        HttpStatus.NOT_FOUND,
        'USER_NOT_FOUND',
        'Không tìm thấy người dùng',
      );
    }

    // Bước 3: Cập nhật trạng thái và thu hồi ngay mọi phiên đăng nhập nếu khóa tài khoản
    user.status = status;
    if (status === EUserStatus.BLOCKED) {
      user.tokenVersion = (user.tokenVersion ?? 0) + 1;
    }
    const updated = await this.userRepository.save(user);

    if (status === EUserStatus.BLOCKED) {
      await this.redisService.revokeAllUserRefreshTokens(targetUserId);
    }

    const statusMessage =
      status === EUserStatus.BLOCKED ? 'bị khóa' : 'được mở khóa';
    this.eventEmitter.emit('notification.create', {
      userId: targetUserId,
      subject: 'Thay đổi trạng thái tài khoản',
      content: `Tài khoản của bạn đã ${statusMessage}. Nếu có thắc mắc, vui lòng liên hệ CSKH.`,
      type: ENotificationType.SYSTEM,
    });

    return new ApiResponse(
      true,
      `Cập nhật trạng thái người dùng thành ${status}`,
      this.toPublicUser(updated),
    );
  }

  /**
   * Chuyển đổi vai trò tài khoản giữa Khách hàng (CUSTOMER) và Nhân viên (STAFF).
   * Cấm tự đổi vai trò chính mình, cấm can thiệp tài khoản ADMIN và thu hồi ngay toàn bộ phiên Redis cũ.
   *
   * @param targetUserId ID tài khoản cần đổi vai trò
   * @param role Vai trò đích (chỉ CUSTOMER hoặc STAFF)
   * @param actorId ID quản trị viên thực hiện thao tác
   * @returns Thông tin công khai của tài khoản sau khi cập nhật
   */
  async updateUserRole(
    targetUserId: number,
    role: EUserRole.CUSTOMER | EUserRole.STAFF,
    actorId: number,
  ): Promise<ApiResponse<IUserPublicResponse>> {
    if (actorId === targetUserId) {
      throw new CustomException(
        HttpStatus.BAD_REQUEST,
        'CANNOT_CHANGE_OWN_ROLE',
        'Không thể tự thay đổi vai trò của chính tài khoản đang sử dụng',
      );
    }

    if (role !== EUserRole.CUSTOMER && role !== EUserRole.STAFF) {
      throw new CustomException(
        HttpStatus.BAD_REQUEST,
        'INVALID_TARGET_ROLE',
        'Chỉ cho phép phân quyền giữa Khách hàng và Nhân viên',
      );
    }

    const user = await this.userRepository
      .createQueryBuilder('user')
      .addSelect('user.tokenVersion')
      .where('user.id = :id', { id: targetUserId })
      .getOne();

    if (!user) {
      throw new CustomException(
        HttpStatus.NOT_FOUND,
        'USER_NOT_FOUND',
        'Không tìm thấy người dùng',
      );
    }

    if (user.role === EUserRole.ADMIN) {
      throw new CustomException(
        HttpStatus.FORBIDDEN,
        'CANNOT_CHANGE_ADMIN_ROLE',
        'Không thể thay đổi vai trò của tài khoản quản trị viên',
      );
    }

    if (user.role === role) {
      return new ApiResponse(
        true,
        'Vai trò người dùng không thay đổi',
        this.toPublicUser(user),
      );
    }

    user.role = role;
    if (role === EUserRole.CUSTOMER) {
      user.cinemaId = null;
    }
    user.tokenVersion = (user.tokenVersion ?? 0) + 1;
    const updated = await this.userRepository.save(user);
    await this.redisService.revokeAllUserRefreshTokens(targetUserId);

    const roleLabel = role === EUserRole.STAFF ? 'Nhân viên rạp' : 'Khách hàng';
    this.eventEmitter.emit('notification.create', {
      userId: targetUserId,
      subject: 'Cập nhật vai trò tài khoản',
      content: `Tài khoản của bạn đã được chuyển sang vai trò ${roleLabel}. Vui lòng đăng nhập lại để áp dụng quyền mới.`,
      type: ENotificationType.SYSTEM,
    });

    return new ApiResponse(
      true,
      `Đã cập nhật vai trò người dùng thành ${role}`,
      this.toPublicUser(updated),
    );
  }

  async getProfile(userId: number): Promise<ApiResponse<IUserPublicResponse>> {
    const user = await this.userRepository.findOne({ where: { id: userId } });
    if (!user) {
      throw new CustomException(
        HttpStatus.NOT_FOUND,
        'USER_NOT_FOUND',
        'Không tìm thấy người dùng',
      );
    }
    return new ApiResponse(
      true,
      'Lấy thông tin cá nhân thành công',
      this.toPublicUser(user),
    );
  }

  /**
   * Cập nhật hồ sơ cá nhân của người dùng hiện tại (chỉ các trường hồ sơ cho phép).
   *
   * @param userId ID người dùng lấy từ JWT
   * @param dto Thông tin hồ sơ cần cập nhật
   * @returns Hồ sơ sau khi lưu xuống PostgreSQL
   */
  async updateProfile(
    userId: number,
    dto: UpdateProfileDto,
  ): Promise<ApiResponse<IUserPublicResponse>> {
    const user = await this.userRepository.findOne({ where: { id: userId } });
    if (!user) {
      throw new CustomException(
        HttpStatus.NOT_FOUND,
        'USER_NOT_FOUND',
        'Không tìm thấy người dùng',
      );
    }

    // Gán tường minh từng trường hồ sơ để tránh rủi ro ghi đè trường nhạy cảm
    if (dto.fullName !== undefined) {
      const trimmedName = dto.fullName.trim();
      if (!trimmedName) {
        throw new CustomException(
          HttpStatus.BAD_REQUEST,
          'VALIDATION_FAILED',
          'Vui lòng nhập họ và tên',
        );
      }
      user.fullName = trimmedName;
    }

    if (dto.phone !== undefined) {
      user.phone = dto.phone ? dto.phone.trim() : null;
    }

    if (dto.gender !== undefined) {
      user.gender = dto.gender ?? null;
    }

    if (dto.dateOfBirth !== undefined) {
      const nextDate = dto.dateOfBirth?.slice(0, 10) ?? null;
      const currentDate = user.dateOfBirth && toDateOnly(user.dateOfBirth);
      // Quà sinh nhật tính theo ngày này nên khách chỉ được khai một lần
      if (currentDate && nextDate !== currentDate) {
        throw new CustomException(
          HttpStatus.CONFLICT,
          'DATE_OF_BIRTH_LOCKED',
          'Ngày sinh đã khai không tự đổi được. Vui lòng liên hệ rạp nếu cần sửa',
        );
      }
      if (nextDate) {
        this.assertPastDate(nextDate);
        user.dateOfBirth = new Date(`${nextDate}T00:00:00Z`);
      }
    }

    const updated = await this.userRepository.save(user);

    this.eventEmitter.emit('notification.create', {
      userId,
      subject: 'Cập nhật hồ sơ',
      content: 'Thông tin cá nhân của bạn đã được cập nhật thành công.',
      type: ENotificationType.ACCOUNT,
      link: '/profile',
    });

    return new ApiResponse(
      true,
      'Cập nhật thông tin cá nhân thành công',
      this.toPublicUser(updated),
    );
  }

  /**
   * Tìm nhanh khách hàng theo email hoặc số điện thoại cho nhân viên bán vé tại quầy.
   * Escape các ký tự wildcard %, _ trước khi truyền vào PostgreSQL ILIKE.
   */
  async searchUser(
    keyword: string | undefined,
  ): Promise<ApiResponse<IUserPublicResponse[]>> {
    if (!keyword || keyword.trim() === '') {
      return new ApiResponse(true, 'Kết quả rỗng', []);
    }

    const escapedKeyword = this.escapeLikePattern(keyword.trim());
    const users = await this.userRepository
      .createQueryBuilder('user')
      // Quầy vé chỉ cần tìm khách; không để lộ tài khoản nhân viên và quản lý
      .where('user.role = :role', { role: EUserRole.CUSTOMER })
      .andWhere(
        `(user.email ILIKE :keyword ESCAPE '\\' OR user.phone ILIKE :keyword ESCAPE '\\')`,
        { keyword: `%${escapedKeyword}%` },
      )
      .take(USER_SEARCH_LIMIT)
      .getMany();

    return new ApiResponse(
      true,
      'Tìm kiếm thành công',
      users.map((u) => this.toPublicUser(u)),
    );
  }

  /**
   * Quản lý sửa ngày sinh khi khách khai nhầm. Mã sinh nhật đã tặng trong năm vẫn tính,
   * nên đổi ngày không giúp khách nhận thêm mã.
   *
   * @throws CustomException (404) Khi không tìm thấy tài khoản
   */
  async correctDateOfBirth(
    targetUserId: number,
    dateOfBirth: string,
  ): Promise<ApiResponse<IUserPublicResponse>> {
    const user = await this.userRepository.findOne({
      where: { id: targetUserId },
    });
    if (!user) {
      throw new CustomException(
        HttpStatus.NOT_FOUND,
        'USER_NOT_FOUND',
        'Không tìm thấy người dùng',
      );
    }
    const nextDate = dateOfBirth.slice(0, 10);
    this.assertPastDate(nextDate);
    user.dateOfBirth = new Date(`${nextDate}T00:00:00Z`);
    const updated = await this.userRepository.save(user);
    return new ApiResponse(
      true,
      'Đã sửa ngày sinh',
      this.toPublicUser(updated),
    );
  }

  private assertPastDate(date: string): void {
    if (date > vietnamToday()) {
      throw new CustomException(
        HttpStatus.BAD_REQUEST,
        'INVALID_DATE_OF_BIRTH',
        'Ngày sinh không thể lớn hơn ngày hiện tại',
      );
    }
  }

  private escapeLikePattern(value: string): string {
    return value.replace(/[\\%_]/g, (char) => `\\${char}`);
  }

  /**
   * Phân công rạp soát vé cho nhân viên.
   *
   * @param targetUserId ID tài khoản nhân viên
   * @param cinemaId Rạp phụ trách, null để bỏ phân công
   * @returns Tài khoản sau khi cập nhật
   * @throws CustomException (400/404) Khi tài khoản không phải nhân viên hoặc rạp không tồn tại
   */
  async updateStaffCinema(
    targetUserId: number,
    cinemaId: number | null,
  ): Promise<ApiResponse<IUserPublicResponse>> {
    const user = await this.userRepository.findOne({
      where: { id: targetUserId },
    });
    if (!user) {
      throw new CustomException(
        HttpStatus.NOT_FOUND,
        'USER_NOT_FOUND',
        'Không tìm thấy người dùng',
      );
    }
    if (user.role !== EUserRole.STAFF) {
      throw new CustomException(
        HttpStatus.BAD_REQUEST,
        'NOT_A_STAFF_ACCOUNT',
        'Chỉ phân công rạp cho tài khoản nhân viên',
      );
    }
    if (cinemaId !== null) {
      await this.findCinemaOrThrow(cinemaId);
    }

    user.cinemaId = cinemaId;
    const updated = await this.userRepository.save(user);
    return new ApiResponse(
      true,
      'Cập nhật rạp phụ trách thành công',
      this.toPublicUser(updated),
    );
  }

  /**
   * Quản lý tạo tài khoản nhân viên và gán rạp ngay. Không ai biết mật khẩu ban đầu:
   * nhân viên nhận email mời rồi tự đặt mật khẩu qua mã xác thực.
   *
   * @param dto Họ tên, email, số điện thoại và rạp phụ trách
   * @returns Tài khoản vừa tạo và email mời đã gửi được hay chưa
   * @throws CustomException (404) Khi rạp không tồn tại
   * @throws CustomException (409) Khi email đã có tài khoản
   */
  async createStaff(
    dto: CreateStaffDto,
  ): Promise<ApiResponse<ICreateStaffResponse>> {
    // Bước 1: Kiểm tra rạp và email trước khi tạo
    const cinema = await this.findCinemaOrThrow(dto.cinemaId);
    const existing = await this.userRepository.findOne({
      where: { email: dto.email },
    });
    if (existing) {
      throw new CustomException(
        HttpStatus.CONFLICT,
        'USER_EXISTS',
        'Email này đã có tài khoản. Hãy đổi vai trò của tài khoản đó thay vì tạo mới',
      );
    }

    // Bước 2: SECURITY: đặt mật khẩu ngẫu nhiên không lưu lại ở đâu, nên không thể đăng nhập trước khi tự đặt
    const user = await this.userRepository.save(
      this.userRepository.create({
        email: dto.email,
        fullName: dto.fullName,
        phone: dto.phone?.trim() || null,
        password: await bcrypt.hash(
          randomBytes(UNUSABLE_PASSWORD_BYTES).toString('base64url'),
          BCRYPT_SALT_ROUNDS,
        ),
        role: EUserRole.STAFF,
        status: EUserStatus.ACTIVE,
        cinemaId: cinema.id,
        tokenVersion: 0,
      }),
    );

    // Bước 3: Gửi email mời; lỗi email không xóa tài khoản vì nhân viên vẫn tự đặt mật khẩu được
    const isInviteSent = await this.sendStaffInvite(user, cinema.name);
    return new ApiResponse(true, 'Đã tạo tài khoản nhân viên', {
      user: this.toPublicUser(user),
      isInviteSent,
    });
  }

  private async sendStaffInvite(
    user: User,
    cinemaName: string,
  ): Promise<boolean> {
    const frontendUrl = (
      this.configService.get<string>(ENV_VARS.FRONTEND_URL) ||
      'http://localhost:5173'
    )
      .split(',')[0]
      .trim();
    try {
      await this.mailService.sendNoticeEmail({
        toEmail: user.email,
        customerName: user.fullName,
        subject: 'Tài khoản nhân viên của bạn đã sẵn sàng',
        paragraphs: [
          'Quản lý vừa tạo tài khoản nhân viên cho bạn. Hãy đặt mật khẩu để bắt đầu sử dụng.',
          'Bấm nút bên dưới, nhập email này, lấy mã xác thực rồi đặt mật khẩu mới.',
        ],
        details: [
          ['Email đăng nhập', user.email],
          ['Rạp phụ trách', cinemaName],
        ],
        action: {
          label: 'Đặt mật khẩu',
          url: `${frontendUrl}/forgot-password`,
        },
      });
      return true;
    } catch (error) {
      this.logger.error(
        `Không gửi được email mời cho nhân viên #${user.id}`,
        error instanceof Error ? error.stack : undefined,
      );
      return false;
    }
  }

  private async findCinemaOrThrow(cinemaId: number): Promise<Cinema> {
    const cinema = await this.userRepository.manager.findOne(Cinema, {
      where: { id: cinemaId },
    });
    if (!cinema) {
      throw new CustomException(
        HttpStatus.NOT_FOUND,
        'CINEMA_NOT_FOUND',
        'Không tìm thấy rạp chiếu',
      );
    }
    return cinema;
  }

  private toPublicUser(user: User): IUserPublicResponse {
    return {
      id: user.id,
      fullName: user.fullName,
      dateOfBirth: user.dateOfBirth ?? null,
      gender: user.gender ?? null,
      phone: user.phone ?? null,
      email: user.email,
      role: user.role,
      status: user.status,
      loyaltyPoints: user.loyaltyPoints,
      cinemaId: user.cinemaId ?? null,
      createdAt: user.createdAt,
    };
  }
}
