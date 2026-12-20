import { Cinema } from '../cinema/entities/cinema.entity';
import { HttpStatus, Injectable } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ApiResponse } from '../../core/dto/ApiResponse.dto';
import { CustomException } from '../../core/exceptions/custom.exception';
import { ENotificationType } from '../notification/enums/notification.enum';
import { RedisService } from '../redis/redis.service';
import { GetUsersQueryDto, UpdateProfileDto } from './dto/users.dto';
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

export interface ILoyaltyInfoResponse {
  loyaltyPoints: number;
  pointValue: number;
  earnRate: number;
  maxDiscountRate: number;
}

const LOYALTY_POINT_VALUE_VND = 1;
const LOYALTY_EARN_RATE = 0.1;
const LOYALTY_MAX_DISCOUNT_RATE = 0.2;
const USER_SEARCH_LIMIT = 10;

@Injectable()
export class UsersService {
  constructor(
    @InjectRepository(User)
    private readonly userRepository: Repository<User>,
    private readonly redisService: RedisService,
    private readonly eventEmitter: EventEmitter2,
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
      if (dto.dateOfBirth) {
        const parsedDate = new Date(dto.dateOfBirth);
        if (parsedDate.getTime() > Date.now()) {
          throw new CustomException(
            HttpStatus.BAD_REQUEST,
            'INVALID_DATE_OF_BIRTH',
            'Ngày sinh không thể lớn hơn ngày hiện tại',
          );
        }
        user.dateOfBirth = parsedDate;
      } else {
        user.dateOfBirth = null;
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
   * Trả về thông tin điểm tích lũy và chính sách quy đổi điểm hiện hành.
   */
  async getLoyaltyInfo(
    userId: number,
  ): Promise<ApiResponse<ILoyaltyInfoResponse>> {
    const user = await this.userRepository.findOne({ where: { id: userId } });
    if (!user) {
      throw new CustomException(
        HttpStatus.NOT_FOUND,
        'USER_NOT_FOUND',
        'Không tìm thấy người dùng',
      );
    }

    return new ApiResponse(true, 'Lấy thông tin điểm tích lũy thành công', {
      loyaltyPoints: user.loyaltyPoints,
      pointValue: LOYALTY_POINT_VALUE_VND,
      earnRate: LOYALTY_EARN_RATE,
      maxDiscountRate: LOYALTY_MAX_DISCOUNT_RATE,
    });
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
      .where(`user.email ILIKE :keyword ESCAPE '\\'`, {
        keyword: `%${escapedKeyword}%`,
      })
      .orWhere(`user.phone ILIKE :keyword ESCAPE '\\'`, {
        keyword: `%${escapedKeyword}%`,
      })
      .take(USER_SEARCH_LIMIT)
      .getMany();

    return new ApiResponse(
      true,
      'Tìm kiếm thành công',
      users.map((u) => this.toPublicUser(u)),
    );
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
    if (
      cinemaId !== null &&
      !(await this.userRepository.manager.findOne(Cinema, {
        where: { id: cinemaId },
      }))
    ) {
      throw new CustomException(
        HttpStatus.NOT_FOUND,
        'CINEMA_NOT_FOUND',
        'Không tìm thấy rạp chiếu',
      );
    }

    user.cinemaId = cinemaId;
    const updated = await this.userRepository.save(user);
    return new ApiResponse(
      true,
      'Cập nhật rạp phụ trách thành công',
      this.toPublicUser(updated),
    );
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
