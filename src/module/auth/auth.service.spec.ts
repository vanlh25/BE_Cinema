import { HttpStatus } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { JwtService } from '@nestjs/jwt';
import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import * as bcrypt from 'bcrypt';
import { ENV_VARS } from '../../constants/env.constants';
import { CustomException } from '../../core/exceptions/custom.exception';
import { MailService } from '../mails/mail.service';
import { RedisService } from '../redis/redis.service';
import { User } from '../users/entities/user.entity';
import { EUserRole, EUserStatus } from '../users/enums/user.enum';
import { AuthService } from './auth.service';
import { EOtpPurpose } from './enums/otp.enum';

describe('AuthService', () => {
  let service: AuthService;
  let userRepoMock: {
    createQueryBuilder: jest.Mock;
    findOne: jest.Mock;
    create: jest.Mock;
    save: jest.Mock;
    update: jest.Mock;
    increment: jest.Mock;
  };
  let jwtServiceMock: {
    sign: jest.Mock;
    verifyAsync: jest.Mock;
  };
  let redisServiceMock: {
    saveRefreshToken: jest.Mock;
    hasRefreshToken: jest.Mock;
    revokeRefreshToken: jest.Mock;
    expireRefreshTokenSoon: jest.Mock;
    revokeAllUserRefreshTokens: jest.Mock;
    blacklistAccessToken: jest.Mock;
    isOtpCooldownActive: jest.Mock;
    setOtp: jest.Mock;
    setOtpCooldown: jest.Mock;
    deleteOtp: jest.Mock;
  };
  let mailServiceMock: { sendOtpEmail: jest.Mock };
  let eventEmitterMock: { emit: jest.Mock };

  const buildSelectQueryBuilder = (user: Partial<User> | null) => ({
    select: jest.fn().mockReturnThis(),
    where: jest.fn().mockReturnThis(),
    getOne: jest.fn().mockResolvedValue(user),
  });

  beforeEach(async () => {
    userRepoMock = {
      createQueryBuilder: jest.fn(),
      findOne: jest.fn(),
      create: jest.fn(),
      save: jest.fn(),
      update: jest.fn(),
      increment: jest.fn(),
    };

    jwtServiceMock = {
      sign: jest
        .fn()
        .mockReturnValueOnce('access-token-1')
        .mockReturnValueOnce('refresh-token-1'),
      verifyAsync: jest.fn(),
    };

    redisServiceMock = {
      saveRefreshToken: jest.fn().mockResolvedValue(undefined),
      hasRefreshToken: jest.fn(),
      revokeRefreshToken: jest.fn().mockResolvedValue(undefined),
      expireRefreshTokenSoon: jest.fn().mockResolvedValue(undefined),
      revokeAllUserRefreshTokens: jest.fn().mockResolvedValue(undefined),
      blacklistAccessToken: jest.fn().mockResolvedValue(undefined),
      isOtpCooldownActive: jest.fn().mockResolvedValue(false),
      setOtp: jest.fn().mockResolvedValue(undefined),
      setOtpCooldown: jest.fn().mockResolvedValue(undefined),
      deleteOtp: jest.fn().mockResolvedValue(undefined),
    };

    mailServiceMock = { sendOtpEmail: jest.fn().mockResolvedValue(undefined) };
    eventEmitterMock = { emit: jest.fn() };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AuthService,
        { provide: JwtService, useValue: jwtServiceMock },
        {
          provide: ConfigService,
          useValue: {
            get: jest.fn((key: string) => {
              if (key === ENV_VARS.JWT_REFRESH_SECRET) return 'refresh-secret';
              if (key === ENV_VARS.JWT_ACCESS_EXPIRES_IN) return '15m';
              if (key === ENV_VARS.JWT_REFRESH_EXPIRES_IN) return '7d';
              return undefined;
            }),
          },
        },
        { provide: getRepositoryToken(User), useValue: userRepoMock },
        { provide: MailService, useValue: mailServiceMock },
        { provide: RedisService, useValue: redisServiceMock },
        { provide: EventEmitter2, useValue: eventEmitterMock },
      ],
    }).compile();

    service = module.get<AuthService>(AuthService);
  });

  describe('login', () => {
    it('chặn đăng nhập với mã 403 khi tài khoản đang bị khóa (BLOCKED)', async () => {
      const hashedPassword = await bcrypt.hash('secret123', 4);
      userRepoMock.createQueryBuilder.mockReturnValue(
        buildSelectQueryBuilder({
          id: 5,
          email: 'blocked@example.com',
          password: hashedPassword,
          role: EUserRole.CUSTOMER,
          status: EUserStatus.BLOCKED,
          tokenVersion: 0,
        }),
      );

      try {
        await service.login({
          email: 'BLOCKED@example.com',
          password: 'secret123',
        });
        fail('Kỳ vọng phải chặn tài khoản BLOCKED');
      } catch (error) {
        expect(error).toBeInstanceOf(CustomException);
        expect((error as CustomException).getStatus()).toBe(
          HttpStatus.FORBIDDEN,
        );
      }
      expect(redisServiceMock.saveRefreshToken).not.toHaveBeenCalled();
    });

    it('cấp cặp Access + Refresh Token và lưu phiên Refresh lên Redis khi hợp lệ', async () => {
      const hashedPassword = await bcrypt.hash('secret123', 4);
      userRepoMock.createQueryBuilder.mockReturnValue(
        buildSelectQueryBuilder({
          id: 7,
          email: 'user@example.com',
          fullName: 'Nguyen Van A',
          password: hashedPassword,
          role: EUserRole.CUSTOMER,
          status: EUserStatus.ACTIVE,
          tokenVersion: 1,
          loyaltyPoints: 500,
          phone: null,
        }),
      );

      const session = await service.login({
        email: '  User@Example.com ',
        password: 'secret123',
      });

      expect(session.response.success).toBe(true);
      expect(session.response.data?.accessToken).toBe('access-token-1');
      expect(session.refreshToken).toBe('refresh-token-1');
      expect(redisServiceMock.saveRefreshToken).toHaveBeenCalledWith(
        7,
        expect.any(String),
        7 * 24 * 60 * 60,
      );
    });
  });

  describe('refreshTokens', () => {
    it('từ chối nếu Refresh Token đã bị thu hồi trên Redis', async () => {
      jwtServiceMock.verifyAsync.mockResolvedValue({
        userId: 7,
        version: 1,
        jti: 'revoked-jti',
        tokenType: 'refresh',
      });
      redisServiceMock.hasRefreshToken.mockResolvedValue(false);

      await expect(service.refreshTokens('old-refresh-token')).rejects.toThrow(
        CustomException,
      );
    });

    it('cấp cặp token mới và chỉ cho token cũ sống thêm ít giây', async () => {
      jwtServiceMock.verifyAsync.mockResolvedValue({
        userId: 7,
        version: 2,
        jti: 'old-jti',
        tokenType: 'refresh',
      });
      redisServiceMock.hasRefreshToken.mockResolvedValue(true);
      userRepoMock.createQueryBuilder.mockReturnValue(
        buildSelectQueryBuilder({
          id: 7,
          email: 'user@example.com',
          fullName: 'Nguyen Van A',
          role: EUserRole.CUSTOMER,
          status: EUserStatus.ACTIVE,
          tokenVersion: 2,
          loyaltyPoints: 100,
          phone: null,
        }),
      );

      const session = await service.refreshTokens('valid-refresh-token');

      expect(redisServiceMock.expireRefreshTokenSoon).toHaveBeenCalledWith(
        7,
        'old-jti',
      );
      expect(redisServiceMock.saveRefreshToken).toHaveBeenCalledTimes(1);
      expect(session.response.data?.accessToken).toBe('access-token-1');
    });
  });

  describe('logout', () => {
    const phone = {
      id: 7,
      email: 'user@example.com',
      fullName: 'Nguyen Van A',
      role: EUserRole.CUSTOMER,
      status: EUserStatus.ACTIVE,
      loyaltyPoints: 0,
      jti: 'active-jti',
      tokenExp: Math.floor(Date.now() / 1000) + 300,
    };

    it('chỉ kết thúc phiên của thiết bị đang dùng', async () => {
      jwtServiceMock.verifyAsync.mockResolvedValue({
        userId: 7,
        jti: 'this-device',
        tokenType: 'refresh',
      });
      await service.logout(phone, 'cookie-token');

      expect(redisServiceMock.blacklistAccessToken).toHaveBeenCalledWith(
        'active-jti',
        expect.any(Number),
      );
      expect(redisServiceMock.revokeRefreshToken).toHaveBeenCalledWith(
        7,
        'this-device',
      );
      expect(userRepoMock.increment).not.toHaveBeenCalled();
      expect(
        redisServiceMock.revokeAllUserRefreshTokens,
      ).not.toHaveBeenCalled();
    });

    it('không thu hồi phiên của người khác khi cookie không thuộc tài khoản này', async () => {
      jwtServiceMock.verifyAsync.mockResolvedValue({
        userId: 8,
        jti: 'other-user',
        tokenType: 'refresh',
      });
      await service.logout(phone, 'cookie-token');
      expect(redisServiceMock.revokeRefreshToken).not.toHaveBeenCalled();
    });
  });

  describe('sendOtp', () => {
    it('chặn ghi OTP lên Redis nếu email đăng ký đã tồn tại', async () => {
      userRepoMock.findOne.mockResolvedValue({ id: 1, email: 'a@b.com' });

      await expect(
        service.sendOtp({ email: 'a@b.com', purpose: EOtpPurpose.REGISTER }),
      ).rejects.toThrow(CustomException);

      expect(redisServiceMock.setOtp).not.toHaveBeenCalled();
      expect(mailServiceMock.sendOtpEmail).not.toHaveBeenCalled();
    });
  });
});
