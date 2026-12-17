import { Injectable, HttpStatus } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { User } from './entities/user.entity';
import { ApiResponse } from '../../core/dto/ApiResponse.dto';
import { CustomException } from '../../core/exceptions/custom.exception';
import { EUserStatus } from './enums/user.enum';
import { UpdateProfileDto } from './dto/users.dto';

import { ENotificationType } from '../notification/enums/notification.enum';
import { EventEmitter2 } from '@nestjs/event-emitter';

@Injectable()
export class UsersService {
  constructor(
    @InjectRepository(User)
    private readonly userRepository: Repository<User>,
    private readonly eventEmitter: EventEmitter2,
  ) {}

  async getAllUsers(page: number = 1, pageSize: number = 10): Promise<ApiResponse<User[]>> {
    const skip = (page - 1) * pageSize;
    const [users, totalItems] = await this.userRepository.findAndCount({
      skip,
      take: pageSize,
      order: { id: 'DESC' },
    });
    const totalPages = Math.ceil(totalItems / pageSize);
    const response = new ApiResponse(true, 'Lấy danh sách người dùng thành công', users);
    response.pagination = { page: Number(page), pageSize: Number(pageSize), totalItems, totalPages };
    return response;
  }

  async updateUserStatus(userId: number, status: EUserStatus): Promise<ApiResponse<User>> {
    const user = await this.userRepository.findOne({ where: { id: userId } });
    if (!user) {
      throw new CustomException(HttpStatus.NOT_FOUND, 'USER_NOT_FOUND', 'Không tìm thấy người dùng');
    }
    user.status = status;
    const updated = await this.userRepository.save(user);

    // Phát sự kiện thông báo khóa/mở khóa tài khoản
    const statusMessage = status === EUserStatus.BLOCKED ? 'bị khóa' : 'được mở khóa';
    this.eventEmitter.emit('notification.create', {
      userId,
      subject: 'Thay đổi trạng thái tài khoản',
      content: `Tài khoản của bạn đã ${statusMessage}. Nếu có thắc mắc, vui lòng liên hệ CSKH.`,
      type: ENotificationType.SYSTEM,
    });

    return new ApiResponse(true, `Cập nhật trạng thái người dùng thành ${status}`, updated);
  }

  async getProfile(userId: number): Promise<ApiResponse<User>> {
    const user = await this.userRepository.findOne({ where: { id: userId } });
    if (!user) {
      throw new CustomException(HttpStatus.NOT_FOUND, 'USER_NOT_FOUND', 'Không tìm thấy người dùng');
    }
    return new ApiResponse(true, 'Lấy thông tin cá nhân thành công', user);
  }

  async updateProfile(userId: number, dto: UpdateProfileDto): Promise<ApiResponse<User>> {
    const user = await this.userRepository.findOne({ where: { id: userId } });
    if (!user) {
      throw new CustomException(HttpStatus.NOT_FOUND, 'USER_NOT_FOUND', 'Khong tim thay nguoi dung');
    }

    const updateData: Record<string, unknown> = {};

    if (dto.fullName !== undefined) {
      const fullName = dto.fullName.trim();
      if (!fullName) {
        throw new CustomException(HttpStatus.BAD_REQUEST, 'VALIDATION_FAILED', 'Vui long nhap ho va ten');
      }
      updateData.fullName = fullName;
    }

    if (dto.phone !== undefined) {
      updateData.phone = dto.phone?.trim() || null;
    }

    if (dto.gender !== undefined) {
      updateData.gender = dto.gender?.trim() || null;
    }

    if (dto.dateOfBirth !== undefined) {
      updateData.dateOfBirth = dto.dateOfBirth ? new Date(dto.dateOfBirth) : null;
    }

    Object.assign(user, updateData);

    const updated = await this.userRepository.save(user);

    this.eventEmitter.emit('notification.create', {
      userId,
      subject: 'Cập nhật hồ sơ',
      content: 'Thông tin cá nhân của bạn đã được cập nhật thành công.',
      type: ENotificationType.ACCOUNT,
      link: '/profile',
    });

    return new ApiResponse(true, 'Cập nhật thông tin cá nhân thành công', updated);
  }

  /**
   * Trả về thông tin điểm tích lũy cho frontend:
   * - Số điểm hiện tại
   * - Tỷ lệ tích điểm (10%)
   * - Giới hạn giảm giá bằng điểm (20%)
   * - 1 điểm = 1 VNĐ
   */
  async getLoyaltyInfo(userId: number): Promise<ApiResponse<any>> {
    const user = await this.userRepository.findOne({ where: { id: userId } });
    if (!user) {
      throw new CustomException(HttpStatus.NOT_FOUND, 'USER_NOT_FOUND', 'Không tìm thấy người dùng');
    }
    return new ApiResponse(true, 'Lấy thông tin điểm tích lũy thành công', {
      loyaltyPoints: user.loyaltyPoints,
      pointValue: 1,           // 1 điểm = 1 VNĐ
      earnRate: 0.10,           // 10% giá trị đơn hàng
      maxDiscountRate: 0.20,    // Tối đa 20% tổng đơn
    });
  }

  async searchUser(keyword: string): Promise<ApiResponse<User[]>> {
    if (!keyword || keyword.trim() === '') {
      return new ApiResponse(true, 'Kết quả rỗng', []);
    }
    const normalizedKeyword = keyword.trim();
    // Dùng ILIKE trên PostgreSQL để tìm kiếm không phân biệt hoa/thường
    const qb = this.userRepository.createQueryBuilder('user');
    qb.where('user.email ILIKE :keyword', { keyword: `%${normalizedKeyword}%` })
      .orWhere('user.phone ILIKE :keyword', { keyword: `%${normalizedKeyword}%` })
      .take(10);
    const users = await qb.getMany();
    return new ApiResponse(true, 'Tìm kiếm thành công', users);
  }
}
