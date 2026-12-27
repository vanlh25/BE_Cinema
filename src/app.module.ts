import { Module } from '@nestjs/common';
import { ThrottlerModule } from '@nestjs/throttler';
import { APP_GUARD } from '@nestjs/core';
import { limitByClient } from './core/security/throttler/client-limit';
import { CustomThrottlerGuard } from './core/security/throttler/custom-throttler.guard';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ScheduleModule } from '@nestjs/schedule';
import { EventEmitterModule } from '@nestjs/event-emitter';
import { join } from 'path';

// Infrastructure Modules
import { HealthModule } from './module/health/health.module';
import { RedisModule } from './module/redis/redis.module';
import { DatabaseModule } from './database/database.module';

// Feature Modules
import { AiAdvisorModule } from './module/ai-advisor/ai-advisor.module';
import { AuthModule } from './module/auth/auth.module';
import { HomeModule } from './module/home/home.module';
import { LoyaltyModule } from './module/loyalty/loyalty.module';
import { FavoriteModule } from './module/favorite/favorite.module';
import { ReviewModule } from './module/review/review.module';
import { AuditModule } from './module/audit/audit.module';
import { ContentModule } from './module/content/content.module';
import { MovieModule } from './module/movie/movie.module';
import { BookingModule } from './module/booking/booking.module';
import { CinemaModule } from './module/cinema/cinema.module';
import { ConcessionModule } from './module/concession/concession.module';
import { NotificationModule } from './module/notification/notification.module';
import { PaymentModule } from './module/payment/payment.module';
import { PricingModule } from './module/pricing/pricing.module';
import { PromotionModule } from './module/promotion/promotion.module';
import { ShiftModule } from './module/shift/shift.module';
import { ShowtimeModule } from './module/showtime/showtime.module';
import { TicketModule } from './module/ticket/ticket.module';
import { UsersModule } from './module/users/users.module';
import { StatisticsModule } from './module/statistics/statistics.module';

@Module({
  imports: [
    EventEmitterModule.forRoot(),
    ScheduleModule.forRoot(),
    // Mức chung cho mọi API, các API nhạy cảm gắn @Throttle riêng chặt hơn
    ThrottlerModule.forRoot([
      {
        ttl: 60000,
        limit: limitByClient(200, 600),
      },
    ]),

    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: '.env',
      expandVariables: true,
    }),

    TypeOrmModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        type: 'postgres',
        host: config.get<string>('DB_HOST'),
        port: Number(config.get<string>('DB_PORT')) || 5432,
        username: config.get<string>('DB_USER'),
        password: config.get<string>('DB_PASS'),
        database: config.get<string>('DB_NAME'),
        ssl:
          config.get<string>('DB_SSL') === 'true'
            ? { rejectUnauthorized: false }
            : false,
        autoLoadEntities: true,
        // Mặc định tắt synchronize để quản lý schema an toàn qua PostgreSQL migrations
        synchronize: config.get<string>('DB_SYNCHRONIZE') === 'true',
        migrationsRun: true,
        migrations: [
          join(__dirname, 'migrations/*.js'),
          join(__dirname, 'migrations/*.ts'),
        ],
      }),
    }),

    DatabaseModule,
    RedisModule,
    HealthModule,

    AuthModule,
    HomeModule,
    MovieModule,
    BookingModule,
    CinemaModule,
    ConcessionModule,
    NotificationModule,
    PaymentModule,
    PricingModule,
    PromotionModule,
    ShiftModule,
    ShowtimeModule,
    TicketModule,
    UsersModule,
    StatisticsModule,
    AiAdvisorModule,
    LoyaltyModule,
    ReviewModule,
    FavoriteModule,
    ContentModule,
    AuditModule,
  ],
  controllers: [],
  providers: [
    {
      provide: APP_GUARD,
      useClass: CustomThrottlerGuard,
    },
  ],
})
export class AppModule {}
