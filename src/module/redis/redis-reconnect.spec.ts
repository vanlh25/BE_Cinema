import { ConfigService } from '@nestjs/config';
import Redis from 'ioredis';
import { AddressInfo, createServer, Server, Socket } from 'node:net';
import { RedisService } from './redis.service';

const TEST_TIMEOUT_MS = 20_000;
const MAX_WAIT_MS = 9_500;

/** Tách các lệnh trong gói tin theo giao thức của Redis. */
function parseCommands(raw: string): string[][] {
  const parts = raw.split('\r\n');
  const commands: string[][] = [];
  let index = 0;
  while (parts[index]?.startsWith('*')) {
    const size = Number(parts[index].slice(1));
    const start = index + 2;
    // Mỗi tham số chiếm hai dòng: độ dài rồi tới nội dung
    commands.push(Array.from({ length: size }, (_, i) => parts[start + i * 2]));
    index += 1 + size * 2;
  }
  return commands;
}

describe('RedisService khi mạng mất gói', () => {
  let server: Server;
  let service: RedisService;
  let store: Map<string, string>;
  let sockets: Socket[];
  // Số lệnh dữ liệu tiếp theo vẫn chạy trên máy chủ nhưng không gửi phản hồi
  let lostReplies: number;

  function reply([name, key, value, ...flags]: string[]): string {
    switch (name.toLowerCase()) {
      case 'set':
        if (flags.includes('NX') && store.has(key)) {
          return '$-1\r\n';
        }
        store.set(key, value);
        return '+OK\r\n';
      case 'get': {
        const found = store.get(key);
        return found === undefined
          ? '$-1\r\n'
          : `$${found.length}\r\n${found}\r\n`;
      }
      case 'info':
        return '$9\r\nloading:0\r\n';
      default:
        return '+OK\r\n';
    }
  }

  beforeEach(async () => {
    store = new Map();
    sockets = [];
    lostReplies = 0;
    server = createServer((socket) => {
      sockets.push(socket);
      socket.on('error', () => undefined);
      socket.on('data', (chunk) => {
        for (const command of parseCommands(chunk.toString())) {
          const answer = reply(command);
          const isData = !['info', 'client'].includes(command[0].toLowerCase());
          if (isData && lostReplies > 0) {
            lostReplies -= 1;
          } else {
            socket.write(answer);
          }
        }
      });
    });
    await new Promise<void>((resolve) =>
      server.listen(0, '127.0.0.1', resolve),
    );

    const env: Record<string, string> = {
      REDIS_HOST: '127.0.0.1',
      REDIS_PORT: String((server.address() as AddressInfo).port),
      REDIS_TLS: 'false',
    };
    const config = {
      get: (key: string, fallback?: string) => env[key] ?? fallback,
    } as unknown as ConfigService;
    service = new RedisService(config);
    Object.assign(service, {
      logger: { log: jest.fn(), error: jest.fn(), warn: jest.fn() },
    });
    service.onModuleInit();
  });

  afterEach(async () => {
    const client = Reflect.get(service, 'client') as Redis;
    client.disconnect();
    // ioredis giữ lại đồng hồ chờ của kết nối đã đóng, không xóa thì Jest phải chờ thêm vài giây
    clearTimeout(Reflect.get(client, 'socketTimeoutTimer') as NodeJS.Timeout);
    sockets.forEach((socket) => socket.destroy());
    await new Promise((resolve) => server.close(resolve));
  });

  it(
    'tự nối lại và trả đúng dữ liệu khi một phản hồi bị mất',
    async () => {
      await service.set('phim', 'dang-chieu');
      lostReplies = 1;

      await expect(service.get('phim')).resolves.toBe('dang-chieu');
      expect(sockets).toHaveLength(2);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'vẫn nhận ra khóa của mình khi lệnh khóa được gửi lại',
    async () => {
      lostReplies = 1;

      const isFirstLocked = await service.acquireLock('don-1', 'ma-a', 30);
      const isSecondLocked = await service.acquireLock('don-1', 'ma-b', 30);

      expect(isFirstLocked).toBe(true);
      expect(isSecondLocked).toBe(false);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'báo lỗi trong thời hạn thay vì chờ mãi khi Redis không trả lời',
    async () => {
      lostReplies = Number.MAX_SAFE_INTEGER;
      const startedAt = Date.now();

      const results = await Promise.allSettled([
        service.get('phim'),
        service.saveRefreshToken(1, 'phien-1', 60),
      ]);

      expect(results.map((item) => item.status)).toEqual([
        'rejected',
        'rejected',
      ]);
      expect(Date.now() - startedAt).toBeLessThan(MAX_WAIT_MS);
    },
    TEST_TIMEOUT_MS,
  );
});
