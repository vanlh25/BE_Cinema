import { Injectable, Logger } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { RedisService } from '../redis/redis.service';

export type HealthStatus = 'UP' | 'DOWN';

export interface ISystemHealth {
  status: HealthStatus;
  database: HealthStatus;
  redis: HealthStatus;
  uptimeSeconds: number;
  timestamp: string;
}

const HEALTH_CHECK_TIMEOUT_MS = 3_000;

/**
 * Kiểm tra sức khỏe thực tế của Backend sau khi triển khai.
 * Tự kiểm tra kết nối thật tới PostgreSQL và Redis để chắc chắn hệ thống sẵn sàng phục vụ.
 */
@Injectable()
export class HealthService {
  private readonly logger = new Logger(HealthService.name);

  constructor(
    private readonly dataSource: DataSource,
    private readonly redisService: RedisService,
  ) {}

  async checkHealth(): Promise<ISystemHealth> {
    const [isDatabaseUp, isRedisUp] = await Promise.all([
      this.isDatabaseHealthy(),
      this.isRedisHealthy(),
    ]);

    const status: HealthStatus = isDatabaseUp && isRedisUp ? 'UP' : 'DOWN';

    return {
      status,
      database: isDatabaseUp ? 'UP' : 'DOWN',
      redis: isRedisUp ? 'UP' : 'DOWN',
      uptimeSeconds: Math.floor(process.uptime()),
      timestamp: new Date().toISOString(),
    };
  }

  private async isDatabaseHealthy(): Promise<boolean> {
    try {
      await this.withTimeout(
        this.dataSource.query('SELECT 1'),
        HEALTH_CHECK_TIMEOUT_MS,
      );
      return true;
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn(`Health check PostgreSQL thất bại: ${message}`);
      return false;
    }
  }

  private async isRedisHealthy(): Promise<boolean> {
    try {
      return await this.withTimeout(
        this.redisService.ping(),
        HEALTH_CHECK_TIMEOUT_MS,
      );
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn(`Health check Redis thất bại: ${message}`);
      return false;
    }
  }

  private async withTimeout<T>(
    operation: Promise<T>,
    timeoutMs: number,
  ): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeoutPromise = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        reject(new Error(`Timeout sau ${timeoutMs}ms`));
      }, timeoutMs);
    });

    try {
      return await Promise.race([operation, timeoutPromise]);
    } finally {
      if (timer) {
        clearTimeout(timer);
      }
    }
  }
}
