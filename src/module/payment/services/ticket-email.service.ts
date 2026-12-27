import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { randomUUID } from 'crypto';
import { Repository } from 'typeorm';
import { ApiResponse } from '../../../core/dto/ApiResponse.dto';
import { CustomException } from '../../../core/exceptions/custom.exception';
import type { BookingActor } from '../../../core/security/guest/booking-actor';
import { canOperateCinema } from '../../../core/security/roles/staff-scope';
import { Booking } from '../../booking/entities/booking.entity';
import { EBookingStatus } from '../../booking/enums/booking.enum';
import {
  getBookingContact,
  getBookingPath,
  isBookingOwner,
} from '../../booking/utils/booking-owner';
import { MailService } from '../../mails/mail.service';
import {
  AUDIENCE_LABELS,
  EAudienceType,
} from '../../pricing/enums/pricing.enum';
import { RedisService } from '../../redis/redis.service';
import { Ticket } from '../../ticket/entities/ticket.entity';
import { ETicketStatus } from '../../ticket/enums/ticket.enum';

const RESEND_COOLDOWN_SECONDS = 60;
const MAX_RESENDS_PER_DAY = 5;
const DAY_SECONDS = 24 * 60 * 60;

export interface IResendResult {
  // Đã che bớt để người bấm nhận ra hộp thư mà không lộ địa chỉ đầy đủ
  email: string;
}

type SendableTicket = Ticket & { qrCode: string };

/** Gửi email vé: tự động sau khi trả tiền và gửi lại khi được yêu cầu. */
@Injectable()
export class TicketEmailService {
  private readonly logger = new Logger(TicketEmailService.name);

  constructor(
    @InjectRepository(Booking)
    private readonly bookingRepository: Repository<Booking>,
    private readonly mailService: MailService,
    private readonly redisService: RedisService,
  ) {}

  /** Gửi vé ngay sau khi trả tiền; lỗi chỉ ghi log vì đơn đã hoàn tất. */
  async sendAfterPaid(bookingId: number): Promise<void> {
    try {
      const booking = await this.loadBooking(bookingId);
      const tickets = booking ? this.getUsableTickets(booking) : [];
      if (booking && getBookingContact(booking) && tickets.length > 0) {
        await this.deliver(booking, tickets);
      }
    } catch (error) {
      this.logger.error(
        `Không gửi được email vé cho đơn #${bookingId}`,
        error instanceof Error ? error.stack : undefined,
      );
    }
  }

  /**
   * Gửi lại vé theo yêu cầu của chủ đơn, nhân viên của rạp hoặc quản lý.
   *
   * @throws CustomException (404) Khi đơn không tồn tại hoặc người gọi không được xem
   */
  async resendForActor(
    bookingId: number,
    actor: BookingActor,
  ): Promise<ApiResponse<IResendResult>> {
    const booking = await this.loadBooking(bookingId);
    // SECURITY: đơn của người khác và đơn không tồn tại trả lời giống nhau
    if (
      !booking ||
      (!isBookingOwner(booking, actor) &&
        !canOperateCinema(actor, booking.showtime.room.cinemaId))
    ) {
      throw new CustomException(
        HttpStatus.NOT_FOUND,
        'BOOKING_NOT_FOUND',
        'Không tìm thấy đơn đặt vé',
      );
    }
    return this.resend(booking);
  }

  /** Gửi lại vé cho khách đã nhập đúng mã đơn và thông tin liên hệ. */
  async resendVerified(bookingId: number): Promise<ApiResponse<IResendResult>> {
    const booking = await this.loadBooking(bookingId);
    if (!booking) {
      throw new CustomException(
        HttpStatus.NOT_FOUND,
        'BOOKING_NOT_FOUND',
        'Không tìm thấy đơn đặt vé',
      );
    }
    return this.resend(booking);
  }

  private async resend(booking: Booking): Promise<ApiResponse<IResendResult>> {
    // Bước 1: Chỉ gửi vé còn dùng để vào rạp được
    const contact = getBookingContact(booking);
    if (!contact) {
      throw new CustomException(
        HttpStatus.BAD_REQUEST,
        'NO_EMAIL',
        'Đơn này không có email của khách',
      );
    }
    const tickets = this.getUsableTickets(booking);
    if (
      booking.status !== EBookingStatus.PAID ||
      tickets.length === 0 ||
      booking.showtime.movieEndTime.getTime() <= Date.now()
    ) {
      throw new CustomException(
        HttpStatus.BAD_REQUEST,
        'NO_TICKET_TO_SEND',
        'Đơn này không còn vé dùng được để gửi',
      );
    }

    // Bước 2: Giới hạn số lần để không ai làm đầy hộp thư của khách
    const cooldownKey = `ticket-email:${booking.id}`;
    const token = randomUUID();
    const canSend = await this.redisService.acquireLock(
      cooldownKey,
      token,
      RESEND_COOLDOWN_SECONDS,
    );
    if (!canSend) {
      throw new CustomException(
        HttpStatus.TOO_MANY_REQUESTS,
        'RESEND_TOO_SOON',
        'Vé vừa được gửi, vui lòng đợi một phút rồi thử lại',
      );
    }
    const sentToday = await this.redisService.incrementWithTtl(
      `ticket-email:count:${booking.id}`,
      DAY_SECONDS,
    );
    if (sentToday > MAX_RESENDS_PER_DAY) {
      throw new CustomException(
        HttpStatus.TOO_MANY_REQUESTS,
        'RESEND_LIMIT_REACHED',
        'Đơn này đã gửi lại vé quá nhiều lần trong ngày',
      );
    }

    // Bước 3: Gửi và chờ kết quả, lỗi thì cho thử lại ngay
    try {
      await this.deliver(booking, tickets);
    } catch (error) {
      await this.redisService.releaseLock(cooldownKey, token);
      this.logger.error(
        `Không gửi lại được email vé cho đơn #${booking.id}`,
        error instanceof Error ? error.stack : undefined,
      );
      throw new CustomException(
        HttpStatus.BAD_GATEWAY,
        'MAIL_FAILED',
        'Chưa gửi được email, vui lòng thử lại sau ít phút',
      );
    }
    return new ApiResponse(true, 'Đã gửi lại vé', {
      email: this.maskEmail(contact.email),
    });
  }

  private loadBooking(id: number): Promise<Booking | null> {
    return this.bookingRepository.findOne({
      where: { id },
      relations: [
        'showtime',
        'showtime.movie',
        'showtime.room',
        'showtime.room.cinema',
        'user',
        'tickets',
        'tickets.seat',
      ],
      order: { tickets: { id: 'ASC' } },
    });
  }

  private getUsableTickets(booking: Booking): SendableTicket[] {
    return booking.tickets.filter(
      (ticket): ticket is SendableTicket =>
        Boolean(ticket.qrCode) &&
        ticket.status === ETicketStatus.ACTIVE &&
        !ticket.isCheckedIn,
    );
  }

  private async deliver(
    booking: Booking,
    tickets: SendableTicket[],
  ): Promise<void> {
    const contact = getBookingContact(booking)!;
    const { showtime } = booking;
    const emailTickets = tickets.map((ticket) => ({
      qrCode: ticket.qrCode,
      seatLabel: ticket.seat.label || `${ticket.seat.row}${ticket.seat.number}`,
      audienceLabel:
        ticket.audienceType === EAudienceType.ADULT
          ? null
          : AUDIENCE_LABELS[ticket.audienceType],
    }));
    await this.mailService.sendBookingConfirmationEmail({
      toEmail: contact.email,
      customerName: contact.name,
      orderPath: getBookingPath(booking),
      bookingCode: booking.bookingCode,
      movieTitle: showtime.movie.title,
      cinemaName: showtime.room.cinema.name,
      roomName: showtime.room.name,
      showtimeStart: showtime.publicStartTime,
      seatLabels: emailTickets.map((ticket) => ticket.seatLabel),
      totalAmount: booking.totalAmount,
      tickets: emailTickets,
    });
  }

  private maskEmail(email: string): string {
    const [name, domain] = email.split('@');
    return `${name.slice(0, 2)}***@${domain}`;
  }
}
