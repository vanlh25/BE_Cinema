import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Notification } from './entities/notification.entity';
import { NotificationService } from './notification.service';
import { NotificationController } from './notification.controller';
import { NotificationGateway } from './notification.gateway';
import { AuthModule } from '../auth/auth.module';
import { Booking } from '../booking/entities/booking.entity';
import { MailModule } from '../mails/mail.module';
import { ShowtimeReminderService } from './showtime-reminder.service';
import { User } from '../users/entities/user.entity';

@Module({
  imports: [
    TypeOrmModule.forFeature([Notification, Booking, User]),
    AuthModule,
    MailModule,
  ],
  controllers: [NotificationController],
  providers: [
    NotificationService,
    NotificationGateway,
    ShowtimeReminderService,
  ],
  exports: [NotificationService],
})
export class NotificationModule {}
