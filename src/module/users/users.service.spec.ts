import { HttpStatus } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { RedisService } from '../redis/redis.service';
import { User } from './entities/user.entity';
import { EUserRole, EUserStatus } from './enums/user.enum';
import { UsersService } from './users.service';

describe('UsersService', () => {
  let service: UsersService;
  let queryBuilderMock: {
    addSelect: jest.Mock;
    where: jest.Mock;
    getOne: jest.Mock;
  };
  let userRepoMock: {
    createQueryBuilder: jest.Mock;
    save: jest.Mock;
    findOne: jest.Mock;
  };
  let redisServiceMock: {
    revokeAllUserRefreshTokens: jest.Mock;
  };
  let eventEmitterMock: {
    emit: jest.Mock;
  };

  beforeEach(async () => {
    queryBuilderMock = {
      addSelect: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      getOne: jest.fn(),
    };
    userRepoMock = {
      createQueryBuilder: jest.fn(() => queryBuilderMock),
      save: jest.fn((entity: User) => Promise.resolve(entity)),
      findOne: jest.fn(),
    };
    redisServiceMock = {
      revokeAllUserRefreshTokens: jest.fn().mockResolvedValue(undefined),
    };
    eventEmitterMock = {
      emit: jest.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        UsersService,
        { provide: getRepositoryToken(User), useValue: userRepoMock },
        { provide: RedisService, useValue: redisServiceMock },
        { provide: EventEmitter2, useValue: eventEmitterMock },
      ],
    }).compile();

    service = module.get<UsersService>(UsersService);
  });

  describe('updateUserRole', () => {
    it('chặn quản trị viên tự thay đổi vai trò của chính mình', async () => {
      await expect(
        service.updateUserRole(1, EUserRole.STAFF, 1),
      ).rejects.toMatchObject({
        status: HttpStatus.BAD_REQUEST,
        response: { error: { code: 'CANNOT_CHANGE_OWN_ROLE' } },
      });
    });

    it('chặn thay đổi vai trò của tài khoản quản trị viên khác', async () => {
      queryBuilderMock.getOne.mockResolvedValue({
        id: 2,
        fullName: 'Quản trị phụ',
        email: 'admin2@cinema.vn',
        role: EUserRole.ADMIN,
        status: EUserStatus.ACTIVE,
        tokenVersion: 1,
        loyaltyPoints: 0,
        createdAt: new Date(),
      });

      await expect(
        service.updateUserRole(2, EUserRole.STAFF, 1),
      ).rejects.toMatchObject({
        status: HttpStatus.FORBIDDEN,
        response: { error: { code: 'CANNOT_CHANGE_ADMIN_ROLE' } },
      });
      expect(redisServiceMock.revokeAllUserRefreshTokens).not.toHaveBeenCalled();
    });

    it('chuyển CUSTOMER sang STAFF, tăng tokenVersion và thu hồi phiên Redis ngay lập tức', async () => {
      queryBuilderMock.getOne.mockResolvedValue({
        id: 15,
        fullName: 'Nguyễn Minh',
        email: 'minh@cinema.vn',
        role: EUserRole.CUSTOMER,
        status: EUserStatus.ACTIVE,
        tokenVersion: 3,
        loyaltyPoints: 200,
        createdAt: new Date(),
      });

      const response = await service.updateUserRole(15, EUserRole.STAFF, 1);

      expect(response.success).toBe(true);
      expect(response.data?.role).toBe(EUserRole.STAFF);
      expect(userRepoMock.save).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 15,
          role: EUserRole.STAFF,
          tokenVersion: 4,
        }),
      );
      expect(redisServiceMock.revokeAllUserRefreshTokens).toHaveBeenCalledWith(
        15,
      );
      expect(eventEmitterMock.emit).toHaveBeenCalledWith(
        'notification.create',
        expect.objectContaining({ userId: 15 }),
      );
    });

    it('không thu hồi phiên khi vai trò không thay đổi', async () => {
      queryBuilderMock.getOne.mockResolvedValue({
        id: 16,
        fullName: 'Trần Lan',
        email: 'lan@cinema.vn',
        role: EUserRole.STAFF,
        status: EUserStatus.ACTIVE,
        tokenVersion: 2,
        loyaltyPoints: 0,
        createdAt: new Date(),
      });

      const response = await service.updateUserRole(16, EUserRole.STAFF, 1);

      expect(response.success).toBe(true);
      expect(userRepoMock.save).not.toHaveBeenCalled();
      expect(redisServiceMock.revokeAllUserRefreshTokens).not.toHaveBeenCalled();
    });
  });
});
