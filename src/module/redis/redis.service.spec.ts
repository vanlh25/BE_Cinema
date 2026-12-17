import { ConfigService } from '@nestjs/config';
import { RedisService } from './redis.service';

interface IMockRedisPipeline {
  set: jest.Mock;
  sadd: jest.Mock;
  srem: jest.Mock;
  del: jest.Mock;
  expire: jest.Mock;
  exec: jest.Mock;
}

interface IMockRedisClient {
  set: jest.Mock;
  get: jest.Mock;
  mget: jest.Mock;
  del: jest.Mock;
  exists: jest.Mock;
  eval: jest.Mock;
  smembers: jest.Mock;
  pipeline: jest.Mock<IMockRedisPipeline>;
  quit: jest.Mock;
}

describe('RedisService', () => {
  let service: RedisService;
  let mockClient: IMockRedisClient;
  let mockPipeline: IMockRedisPipeline;

  beforeEach(() => {
    mockPipeline = {
      set: jest.fn().mockReturnThis(),
      sadd: jest.fn().mockReturnThis(),
      srem: jest.fn().mockReturnThis(),
      del: jest.fn().mockReturnThis(),
      expire: jest.fn().mockReturnThis(),
      exec: jest.fn().mockResolvedValue([]),
    };

    mockClient = {
      set: jest.fn(),
      get: jest.fn(),
      mget: jest.fn(),
      del: jest.fn(),
      exists: jest.fn(),
      eval: jest.fn(),
      smembers: jest.fn(),
      pipeline: jest.fn().mockReturnValue(mockPipeline),
      quit: jest.fn().mockResolvedValue('OK'),
    };

    const configMock = {
      get: jest.fn(),
    } as unknown as ConfigService;

    service = new RedisService(configMock);
    // Gắn mock client trực tiếp để kiểm thử logic Lua & key mà không phụ thuộc kết nối mạng thật
    Reflect.set(service, 'client', mockClient);
  });

  describe('holdSeatsAtomic', () => {
    it('giữ thành công nhiều ghế cùng lúc khi Lua trả mảng xung đột rỗng', async () => {
      mockClient.eval.mockResolvedValue([]);

      const result = await service.holdSeatsAtomic(10, [1, 2, 3], 99, 300);

      expect(result).toEqual({ acquired: true, conflictedSeatIds: [] });
      expect(mockClient.eval).toHaveBeenCalledWith(
        expect.any(String),
        3,
        'hold:showtime:10:seat:1',
        'hold:showtime:10:seat:2',
        'hold:showtime:10:seat:3',
        '99',
        '300',
      );
    });

    it('ánh xạ chính xác các ghế bị người khác giữ từ chỉ số Lua (1-based)', async () => {
      mockClient.eval.mockResolvedValue([2, 3]);

      const result = await service.holdSeatsAtomic(10, [11, 22, 33], 99, 300);

      expect(result).toEqual({
        acquired: false,
        conflictedSeatIds: [22, 33],
      });
    });
  });

  describe('releaseSeatsByOwner', () => {
    it('gọi Lua script kèm ownerId để không xóa nhầm khóa ghế của người khác', async () => {
      mockClient.eval.mockResolvedValue(2);

      const released = await service.releaseSeatsByOwner(5, [10, 11], 77);

      expect(released).toBe(2);
      expect(mockClient.eval).toHaveBeenCalledWith(
        expect.any(String),
        2,
        'hold:showtime:5:seat:10',
        'hold:showtime:5:seat:11',
        '77',
      );
    });
  });

  describe('getSeatHolders', () => {
    it('đọc nhiều chủ sở hữu ghế trong 1 lệnh MGET duy nhất', async () => {
      mockClient.mget.mockResolvedValue(['12', null, '45']);

      const holders = await service.getSeatHolders(3, [1, 2, 3]);

      expect(mockClient.mget).toHaveBeenCalledWith(
        'hold:showtime:3:seat:1',
        'hold:showtime:3:seat:2',
        'hold:showtime:3:seat:3',
      );
      expect(holders.get(1)).toBe(12);
      expect(holders.get(2)).toBeNull();
      expect(holders.get(3)).toBe(45);
    });
  });

  describe('Auth blacklist và quản lý Refresh Token', () => {
    it('ghi và kiểm tra trạng thái blacklist Access Token theo jti', async () => {
      mockClient.set.mockResolvedValue('OK');
      mockClient.exists.mockResolvedValue(1);

      await service.blacklistAccessToken('jti-abc', 120);
      const isBlacklisted = await service.isAccessTokenBlacklisted('jti-abc');

      expect(mockClient.set).toHaveBeenCalledWith(
        'auth:blacklist:jti-abc',
        '1',
        'EX',
        120,
      );
      expect(isBlacklisted).toBe(true);
    });

    it('thu hồi toàn bộ Refresh Token đang hoạt động của 1 người dùng', async () => {
      mockClient.smembers.mockResolvedValue(['jti-1', 'jti-2']);
      mockClient.del.mockResolvedValue(3);

      await service.revokeAllUserRefreshTokens(8);

      expect(mockClient.del).toHaveBeenCalledWith(
        'auth:refresh:8:jti-1',
        'auth:refresh:8:jti-2',
        'auth:refresh_set:8',
      );
    });
  });
});
