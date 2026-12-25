import { ConfigService } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import * as bcrypt from 'bcrypt';
import { ENV_VARS } from '../constants/env.constants';
import { User } from '../module/users/entities/user.entity';
import { EUserRole, EUserStatus } from '../module/users/enums/user.enum';
import { DatabaseSeedService } from './database-seed.service';

describe('DatabaseSeedService', () => {
  let service: DatabaseSeedService;

  const mockUserRepository = {
    findOne: jest.fn(),
    create: jest.fn(),
    save: jest.fn(),
  };

  const mockConfigService = {
    get: jest.fn(),
  };

  beforeEach(async () => {
    jest.clearAllMocks();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        DatabaseSeedService,
        { provide: getRepositoryToken(User), useValue: mockUserRepository },
        { provide: ConfigService, useValue: mockConfigService },
      ],
    }).compile();

    service = module.get<DatabaseSeedService>(DatabaseSeedService);
  });

  it('tạo mới tài khoản Admin với mật khẩu hash bcrypt khi chưa tồn tại', async () => {
    mockConfigService.get.mockImplementation((key: string) => {
      if (key === ENV_VARS.ADMIN_MAIL) return 'Admin@Gmail.com';
      if (key === ENV_VARS.ADMIN_PASSWORD) return 'secret_pass';
      return undefined;
    });
    mockUserRepository.findOne.mockResolvedValue(null);
    mockUserRepository.create.mockImplementation((data: Partial<User>) => data);
    mockUserRepository.save.mockResolvedValue({ id: 1 });

    const isCreated = await service.seedDefaultAdmin();

    expect(isCreated).toBe(true);
    expect(mockUserRepository.findOne).toHaveBeenCalledWith({
      where: { email: 'admin@gmail.com' },
    });
    expect(mockUserRepository.save).toHaveBeenCalledTimes(1);

    const savedPayload = mockUserRepository.create.mock
      .calls[0][0] as Partial<User>;
    expect(savedPayload.role).toBe(EUserRole.ADMIN);
    expect(savedPayload.status).toBe(EUserStatus.ACTIVE);
    expect(savedPayload.password).toBeDefined();
    expect(savedPayload.password).not.toBe('secret_pass');
    const isPasswordMatched = await bcrypt.compare(
      'secret_pass',
      savedPayload.password as string,
    );
    expect(isPasswordMatched).toBe(true);
  });

  it('bỏ qua nếu email Admin đã tồn tại (idempotent)', async () => {
    mockConfigService.get.mockImplementation((key: string) => {
      if (key === ENV_VARS.ADMIN_MAIL) return 'admin@gmail.com';
      if (key === ENV_VARS.ADMIN_PASSWORD) return 'secret_pass';
      return undefined;
    });
    mockUserRepository.findOne.mockResolvedValue({
      id: 1,
      email: 'admin@gmail.com',
    });

    const isCreated = await service.seedDefaultAdmin();

    expect(isCreated).toBe(false);
    expect(mockUserRepository.save).not.toHaveBeenCalled();
  });

  it('bỏ qua khi thiếu ADMIN_MAIL hoặc ADMIN_PASSWORD trong .env', async () => {
    mockConfigService.get.mockReturnValue(undefined);

    const isCreated = await service.seedDefaultAdmin();

    expect(isCreated).toBe(false);
    expect(mockUserRepository.findOne).not.toHaveBeenCalled();
  });
});
