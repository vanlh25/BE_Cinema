import { Controller, Get, HttpStatus, Res } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import type { Response } from 'express';
import { ApiResponse } from '../../core/dto/ApiResponse.dto';
import { HealthService, ISystemHealth } from './health.service';

/**
 * Endpoint công khai phục vụ Docker healthcheck và bước Health Check sau khi deploy trên GitHub Actions.
 * Trả HTTP 200 nếu cả PostgreSQL và Redis đều UP, hoặc HTTP 503 nếu có thành phần DOWN.
 */
@Controller('health')
@SkipThrottle()
export class HealthController {
  constructor(private readonly healthService: HealthService) {}

  @Get()
  async getHealth(
    @Res({ passthrough: true }) res: Response,
  ): Promise<ApiResponse<ISystemHealth>> {
    const health = await this.healthService.checkHealth();
    const isHealthy = health.status === 'UP';

    res.status(isHealthy ? HttpStatus.OK : HttpStatus.SERVICE_UNAVAILABLE);

    return new ApiResponse(
      isHealthy,
      isHealthy
        ? 'Hệ thống đang hoạt động bình thường'
        : 'Hệ thống đang gặp sự cố kết nối hạ tầng',
      health,
    );
  }
}
