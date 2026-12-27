import { HttpStatus } from '@nestjs/common';
import type { Response } from 'express';
import { HealthController } from './health.controller';
import { HealthService, ISystemHealth } from './health.service';

describe('HealthController', () => {
  const createMockResponse = () => {
    const status = jest.fn().mockReturnThis();
    return {
      res: { status } as unknown as Response,
      status,
    };
  };

  it('trả HTTP 200 và status UP khi hệ thống khỏe mạnh', async () => {
    const healthPayload: ISystemHealth = {
      status: 'UP',
      database: 'UP',
      redis: 'UP',
      uptimeSeconds: 120,
      timestamp: '2026-12-27T13:30:00.000Z',
    };
    const healthService = {
      checkHealth: jest.fn().mockResolvedValue(healthPayload),
    } as unknown as HealthService;
    const controller = new HealthController(healthService);
    const { res, status } = createMockResponse();

    const body = await controller.getHealth(res);

    expect(status).toHaveBeenCalledWith(HttpStatus.OK);
    expect(body.success).toBe(true);
    expect(body.data).toEqual(healthPayload);
  });

  it('trả HTTP 503 và status DOWN khi DB hoặc Redis gặp sự cố', async () => {
    const healthPayload: ISystemHealth = {
      status: 'DOWN',
      database: 'UP',
      redis: 'DOWN',
      uptimeSeconds: 120,
      timestamp: '2026-12-27T13:30:00.000Z',
    };
    const healthService = {
      checkHealth: jest.fn().mockResolvedValue(healthPayload),
    } as unknown as HealthService;
    const controller = new HealthController(healthService);
    const { res, status } = createMockResponse();

    const body = await controller.getHealth(res);

    expect(status).toHaveBeenCalledWith(HttpStatus.SERVICE_UNAVAILABLE);
    expect(body.success).toBe(false);
    expect(body.data).toEqual(healthPayload);
  });
});
