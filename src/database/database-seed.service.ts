import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import * as bcrypt from 'bcrypt';
import { Repository } from 'typeorm';
import { ENV_VARS } from '../constants/env.constants';
import { User } from '../module/users/entities/user.entity';
import { EUserRole, EUserStatus } from '../module/users/enums/user.enum';

const BCRYPT_SALT_ROUNDS = 10;
const DEFAULT_ADMIN_FULL_NAME = 'System Administrator';

@Injectable()
export class DatabaseSeedService implements OnApplicationBootstrap {
  private readonly logger = new Logger(DatabaseSeedService.name);

  constructor(
    @InjectRepository(User)
    private readonly userRepository: Repository<User>,
    private readonly configService: ConfigService,
  ) {}

  /**
   * Tự động khởi tạo tài khoản quản trị mặc định khi ứng dụng khởi chạy
   * nếu chưa tồn tại email cấu hình trong biến môi trường.
   */
  async onApplicationBootstrap(): Promise<void> {
    await this.seedDefaultAdmin();
  }

  /**
   * Tạo tài khoản Admin mặc định từ ADMIN_MAIL và ADMIN_PASSWORD trong .env.
   * Thao tác an toàn khi chạy lặp nhiều lần (idempotent) và không ghi đè user đã có.
   *
   * @returns true nếu vừa tạo mới tài khoản Admin, false nếu bỏ qua do đã tồn tại hoặc thiếu cấu hình
   */
  async seedDefaultAdmin(): Promise<boolean> {
    // Bước 1: Đọc thông tin email và mật khẩu quản trị từ cấu hình môi trường
    const adminEmail = this.configService
      .get<string>(ENV_VARS.ADMIN_MAIL)
      ?.trim()
      .toLowerCase();
    const adminPassword = this.configService.get<string>(
      ENV_VARS.ADMIN_PASSWORD,
    );

    if (!adminEmail || !adminPassword) {
      this.logger.warn(
        'Bỏ qua seed Admin mặc định vì chưa cấu hình ADMIN_MAIL hoặc ADMIN_PASSWORD',
      );
      return false;
    }

    // Bước 2: Kiểm tra email Admin đã tồn tại trong bảng users hay chưa
    const existingAdmin = await this.userRepository.findOne({
      where: { email: adminEmail },
    });

    if (existingAdmin) {
      return false;
    }

    // Bước 3: Mã hóa mật khẩu bằng bcrypt và lưu tài khoản Admin mới xuống PostgreSQL
    const hashedPassword = await bcrypt.hash(adminPassword, BCRYPT_SALT_ROUNDS);
    const adminUser = this.userRepository.create({
      fullName: DEFAULT_ADMIN_FULL_NAME,
      email: adminEmail,
      password: hashedPassword,
      role: EUserRole.ADMIN,
      status: EUserStatus.ACTIVE,
      loyaltyPoints: 0,
      tokenVersion: 0,
    });

    await this.userRepository.save(adminUser);
    this.logger.log(`Đã khởi tạo tài khoản Admin mặc định: ${adminEmail}`);
    return true;
  }
}
