import { DataSource } from 'typeorm';
import { RedisService } from '../redis/redis.service';
import { HealthService } from './health.service';

describe('HealthService', () => {
  const createDeps = () => {
    const dataSource = {
      query: jest.fn(),
    } as unknown as DataSource;
    const redisService = {
      ping: jest.fn(),
    } as unknown as RedisService;
    return {
      dataSource,
      redisService,
      service: new HealthService(dataSource, redisService),
    };
  };

  it('trả về UP khi cả PostgreSQL và Redis đều phản hồi bình thường', async () => {
    const { dataSource, redisService, service } = createDeps();
    (dataSource.query as jest.Mock).mockResolvedValue([{ '?column?': 1 }]);
    (redisService.ping as jest.Mock).mockResolvedValue(true);

    const result = await service.checkHealth();

    expect(result.status).toBe('UP');
    expect(result.database).toBe('UP');
    expect(result.redis).toBe('UP');
    expect(Number.isInteger(result.uptimeSeconds)).toBe(true);
    expect(result.uptimeSeconds).toBeGreaterThanOrEqual(0);
    expect(Number.isNaN(Date.parse(result.timestamp))).toBe(false);
  });

  it('trả về DOWN khi truy vấn PostgreSQL thất bại', async () => {
    const { dataSource, redisService, service } = createDeps();
    (dataSource.query as jest.Mock).mockRejectedValue(
      new Error('connection refused'),
    );
    (redisService.ping as jest.Mock).mockResolvedValue(true);

    const result = await service.checkHealth();

    expect(result.status).toBe('DOWN');
    expect(result.database).toBe('DOWN');
    expect(result.redis).toBe('UP');
  });

  it('trả về DOWN khi Redis ping trả về false', async () => {
    const { dataSource, redisService, service } = createDeps();
    (dataSource.query as jest.Mock).mockResolvedValue([{ '?column?': 1 }]);
    (redisService.ping as jest.Mock).mockResolvedValue(false);

    const result = await service.checkHealth();

    expect(result.status).toBe('DOWN');
    expect(result.database).toBe('UP');
    expect(result.redis).toBe('DOWN');
  });

  it('trả về DOWN khi Redis ping ném ngoại lệ', async () => {
    const { dataSource, redisService, service } = createDeps();
    (dataSource.query as jest.Mock).mockResolvedValue([{ '?column?': 1 }]);
    (redisService.ping as jest.Mock).mockRejectedValue(
      new Error('redis timeout'),
    );

    const result = await service.checkHealth();

    expect(result.status).toBe('DOWN');
    expect(result.database).toBe('UP');
    expect(result.redis).toBe('DOWN');
  });
});
