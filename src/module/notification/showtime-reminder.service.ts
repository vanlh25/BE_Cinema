import { Injectable, Logger } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Cron, CronExpression } from '@nestjs/schedule';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ENV_VARS } from '../../constants/env.constants';
import { Booking } from '../booking/entities/booking.entity';
import { EBookingStatus } from '../booking/enums/booking.enum';
import {
  getBookingContact,
  getBookingPath,
} from '../booking/utils/booking-owner';
import { MailService } from '../mails/mail.service';
import { formatVietnamTime } from '../payment/utils/format-vietnam-time';
import { EShowtimeStatus } from '../showtime/enums/EShowTimeStatus.enum';
import { ENotificationType } from './enums/notification.enum';

export const REMIND_BEFORE_MINUTES = 120;
const REMIND_BATCH_SIZE = 50;
const SEND_CONCURRENCY = 5;

/** Nhắc khách trước giờ chiếu 2 tiếng bằng thông báo trên web và email. */
@Injectable()
export class ShowtimeReminderService {
  private readonly logger = new Logger(ShowtimeReminderService.name);

  constructor(
    @InjectRepository(Booking)
    private readonly bookingRepository: Repository<Booking>,
    private readonly mailService: MailService,
    private readonly eventEmitter: EventEmitter2,
    private readonly configService: ConfigService,
  ) {}

  /**
   * Mỗi phút tìm các đơn đã trả tiền sắp tới giờ chiếu và chưa được nhắc.
   * Khách mua vé khi chỉ còn dưới 2 tiếng thì không nhắc, vì vừa nhận vé xong.
   */
  @Cron(CronExpression.EVERY_MINUTE)
  async sendReminders(): Promise<void> {
    const bookings = await this.bookingRepository
      .createQueryBuilder('booking')
      .innerJoinAndSelect('booking.showtime', 'showtime')
      .innerJoinAndSelect('showtime.movie', 'movie')
      .innerJoinAndSelect('showtime.room', 'room')
      .innerJoinAndSelect('room.cinema', 'cinema')
      .leftJoinAndSelect('booking.user', 'user')
      .where('booking.status = :paid', { paid: EBookingStatus.PAID })
      .andWhere('showtime.status = :scheduled', {
        scheduled: EShowtimeStatus.SCHEDULED,
      })
      .andWhere('showtime.publicStartTime > now()')
      .andWhere(
        'showtime.publicStartTime <= now() + make_interval(mins => :minutes)',
        { minutes: REMIND_BEFORE_MINUTES },
      )
      .andWhere(
        'booking.createdAt <= showtime.publicStartTime - make_interval(mins => :minutes)',
      )
      .andWhere(
        'booking.remindedFor IS DISTINCT FROM showtime.publicStartTime',
      )
      .orderBy('showtime.publicStartTime', 'ASC')
      .take(REMIND_BATCH_SIZE)
      .getMany();

    for (let i = 0; i < bookings.length; i += SEND_CONCURRENCY) {
      await Promise.all(
        bookings
          .slice(i, i + SEND_CONCURRENCY)
          .map((booking) => this.remind(booking)),
      );
    }
  }

  private async remind(booking: Booking): Promise<void> {
    const { showtime } = booking;
    try {
      // Đánh dấu trước khi gửi: hai máy chủ cùng chạy thì chỉ máy đánh dấu được mới gửi
      const { affected } = await this.bookingRepository
        .createQueryBuilder()
        .update(Booking)
        .set({ remindedFor: showtime.publicStartTime })
        .where('id = :id AND status = :paid', {
          id: booking.id,
          paid: EBookingStatus.PAID,
        })
        .andWhere('"remindedFor" IS DISTINCT FROM :startTime', {
          startTime: showtime.publicStartTime,
        })
        .execute();
      if (!affected) {
        return;
      }

      const startText = formatVietnamTime(showtime.publicStartTime);
      if (booking.userId) {
        this.eventEmitter.emit('notification.create', {
          userId: booking.userId,
          subject: 'Sắp tới giờ chiếu',
          content: `"${showtime.movie.title}" chiếu lúc ${startText} tại ${showtime.room.cinema.name}, ${showtime.room.name}. Ghế ${booking.seatLabels ?? ''}.`,
          type: ENotificationType.SHOWTIME_REMINDER,
          link: getBookingPath(booking),
        });
      }
      await this.sendEmail(booking, startText);
    } catch (error) {
      // Không thử lại để khách không nhận hai email; thông báo trên web đã có
      this.logger.error(
        `Không gửi được email nhắc giờ chiếu cho đơn ${booking.bookingCode}`,
        error instanceof Error ? error.stack : undefined,
      );
    }
  }

  private async sendEmail(booking: Booking, startText: string): Promise<void> {
    const contact = getBookingContact(booking);
    if (!contact) {
      return;
    }
    const { showtime } = booking;
    const frontendUrl = (
      this.configService.get<string>(ENV_VARS.FRONTEND_URL) ||
      'http://localhost:5173'
    )
      .split(',')[0]
      .trim();
    await this.mailService.sendNoticeEmail({
      toEmail: contact.email,
      customerName: contact.name,
      subject: `Sắp tới giờ chiếu - ${showtime.movie.title}`,
      paragraphs: [
        'Suất chiếu của bạn sắp bắt đầu. Hãy đến sớm 15 phút để soát vé và nhận bắp nước.',
      ],
      details: [
        ['Mã đơn', booking.bookingCode],
        ['Phim', showtime.movie.title],
        ['Rạp', `${showtime.room.cinema.name}, ${showtime.room.name}`],
        ['Giờ chiếu', startText],
        ['Ghế', booking.seatLabels ?? ''],
      ],
      action: {
        label: 'Mở vé',
        url: `${frontendUrl}${getBookingPath(booking)}`,
      },
    });
  }
}
