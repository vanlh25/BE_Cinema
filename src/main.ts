import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { ValidationPipe } from '@nestjs/common';
import { HttpExceptionFilter } from './core/common/filters/http-exception.filter';
import { LoggingInterceptor } from './core/common/interceptors/logging.interceptor';
import { NestExpressApplication } from '@nestjs/platform-express';
import { IoAdapter } from '@nestjs/platform-socket.io';
import compression from 'compression';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { getAllowedCorsOrigins } from './core/security/jwt/ws-auth.helper';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);

  app.use(helmet());
  // Lịch chiếu cả rạp nặng vài trăm KB, nén lại còn khoảng một phần mười
  app.use(compression());
  app.use(cookieParser());

  // Chỉ tin địa chỉ khách do proxy đứng trước gửi sang, nếu tin tất cả thì ai cũng tự đổi IP để né giới hạn
  app.set('trust proxy', process.env.TRUST_PROXY || 'loopback');

  app.enableCors({
    origin: getAllowedCorsOrigins(),
    credentials: true,
  });

  // Sử dụng Socket.io adapter cho WebSocket Gateway
  app.useWebSocketAdapter(new IoAdapter(app));

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      transform: true,
    }),
  );

  app.useGlobalFilters(new HttpExceptionFilter());
  app.useGlobalInterceptors(new LoggingInterceptor());

  // Đóng kết nối database và Redis gọn gàng khi máy chủ dừng
  app.enableShutdownHooks();

  await app.listen(process.env.PORT ?? 3000);
}
void bootstrap();
