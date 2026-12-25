import { Controller, Get, INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { ThrottlerModule } from '@nestjs/throttler';
import type { AddressInfo } from 'net';
import { limitByClient } from './client-limit';
import { CustomThrottlerGuard } from './custom-throttler.guard';

const SECRET = 'test-secret';

@Controller()
class PingController {
  @Get('ping')
  ping(): string {
    return 'ok';
  }
}

describe('CustomThrottlerGuard', () => {
  let app: INestApplication;
  let url: string;
  const jwt = new JwtService();
  const tokenOf = (userId: number, secret = SECRET) =>
    jwt.sign({ userId }, { secret });
  const call = async (token?: string) =>
    (
      await fetch(url, {
        headers: token ? { authorization: `Bearer ${token}` } : {},
      })
    ).status;

  beforeEach(async () => {
    const module = await Test.createTestingModule({
      imports: [
        JwtModule.register({}),
        ThrottlerModule.forRoot([{ ttl: 60000, limit: limitByClient(1, 2) }]),
      ],
      controllers: [PingController],
      providers: [
        { provide: ConfigService, useValue: { get: () => SECRET } },
        { provide: APP_GUARD, useClass: CustomThrottlerGuard },
      ],
    }).compile();
    app = module.createNestApplication();
    await app.listen(0, '127.0.0.1');
    const { port } = (
      app.getHttpServer() as { address: () => AddressInfo }
    ).address();
    url = `http://127.0.0.1:${port}/ping`;
  });

  afterEach(() => app.close());

  it('đếm riêng từng tài khoản dù chung một mạng', async () => {
    expect(await call(tokenOf(1))).toBe(200);
    expect(await call(tokenOf(2))).toBe(200);
    expect(await call(tokenOf(1))).toBe(429);
  });

  it('token giả không tạo được hạn mức mới', async () => {
    expect(await call(tokenOf(1, 'fake'))).toBe(200);
    expect(await call(tokenOf(2, 'fake'))).toBe(200);
    expect(await call(tokenOf(3, 'fake'))).toBe(429);
    expect(await call()).toBe(429);
  });
});
