import { HttpStatus, Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, FindOptionsWhere } from 'typeorm';
import { ApiResponse } from '../../../core/dto/ApiResponse.dto';
import { CustomException } from '../../../core/exceptions/custom.exception';
import {
  BookingActor,
  IGuestActor,
} from '../../../core/security/guest/booking-actor';
import { Booking } from '../../booking/entities/booking.entity';
import { EBookingStatus } from '../../booking/enums/booking.enum';
import { isBookingOwner } from '../../booking/utils/booking-owner';
import { normalizeVietnamPhone } from '../../booking/utils/vietnam-phone';
import { RedisService } from '../../redis/redis.service';
import { ETicketStatus } from '../../ticket/enums/ticket.enum';
import {
  GuestScheduleChoiceDto,
  LookupGuestOrderDto,
} from '../dto/guest-order.dto';
import { EAudienceType } from '../../pricing/enums/pricing.enum';
import { Refund } from '../entities/refund.entity';
import { ScheduleChange } from '../entities/schedule-change.entity';
import { ScheduleChangeService } from './schedule-change.service';
import { IResendResult, TicketEmailService } from './ticket-email.service';

const MAX_FAILS_PER_CODE = 5;
// Nhiều người có thể dùng chung một mạng nên nới hơn giới hạn của từng mã đơn
const MAX_FAILS_PER_IP = 15;
const LOOKUP_LOCK_SECONDS = 15 * 60;

export interface IGuestTicket {
  id: number;
  seatLabel: string;
  audienceType: EAudienceType;
  status: ETicketStatus;
  isCheckedIn: boolean;
  // Trống khi vé không còn dùng để vào rạp
  qrCode: string | null;
}

export interface IGuestOrder {
  bookingId: number;
  bookingCode: string;
  status: EBookingStatus;
  customerName: string | null;
  movieTitle: string;
  cinemaName: string;
  cinemaAddress: string;
  roomName: string;
  publicStartTime: Date;
  seatLabels: string | null;
  totalAmount: number;
  expiredAt: Date | null;
  concessions: Array<{ name: string; quantity: number }>;
  concessionsDeliveredAt: Date | null;
  tickets: IGuestTicket[];
  refunds: Refund[];
  scheduleChange: ScheduleChange | null;
}

/** Cho khách không tài khoản xem lại vé và chọn khi suất chiếu đổi giờ. */
@Injectable()
export class GuestOrderService {
  constructor(
    @InjectDataSource()
    private readonly dataSource: DataSource,
    private readonly redisService: RedisService,
    private readonly scheduleChangeService: ScheduleChangeService,
    private readonly ticketEmailService: TicketEmailService,
  ) {}

  /**
   * Tra cứu vé bằng mã đơn cùng email hoặc số điện thoại.
   *
   * @param ip Địa chỉ mạng của người tra cứu, dùng để giới hạn số lần thử sai
   * @throws CustomException (404) Khi hai thông tin không cùng khớp một đơn
   * @throws CustomException (429) Khi thử sai quá nhiều lần
   */
  async lookup(
    dto: LookupGuestOrderDto,
    ip: string,
  ): Promise<ApiResponse<IGuestOrder>> {
    const booking = await this.findByContact(dto, ip);
    return this.toResponse(booking);
  }

  /** Mở vé ngay sau khi trả tiền trên trình duyệt đã đặt, không phải nhập lại thông tin. */
  async getOwnOrder(
    bookingCode: string,
    actor: BookingActor,
  ): Promise<ApiResponse<IGuestOrder>> {
    const booking = await this.findBooking({ bookingCode });
    // SECURITY: đơn của người khác và đơn không tồn tại trả lời giống nhau
    if (!booking || !isBookingOwner(booking, actor)) {
      throw this.notFound();
    }
    return this.toResponse(booking);
  }

  /** Giữ vé hoặc hoàn tiền sau khi suất đổi giờ; phải nhập đúng hai thông tin như lúc tra cứu. */
  async chooseSchedule(
    dto: GuestScheduleChoiceDto,
    ip: string,
  ): Promise<ApiResponse<null>> {
    const booking = await this.findByContact(dto, ip);
    const guest: IGuestActor = {
      role: 'GUEST',
      guestSessionId: booking.guestSessionId ?? '',
    };
    return this.scheduleChangeService.choose(booking.id, guest, dto.action);
  }

  /** Gửi lại email vé; phải nhập đúng hai thông tin như lúc tra cứu. */
  async resendTickets(
    dto: LookupGuestOrderDto,
    ip: string,
  ): Promise<ApiResponse<IResendResult>> {
    const booking = await this.findByContact(dto, ip);
    return this.ticketEmailService.resendVerified(booking.id);
  }

  /** SECURITY: đếm lần sai theo cả mã đơn và địa chỉ mạng để không dò được số điện thoại hay mã đơn. */
  private async findByContact(
    { bookingCode, contact }: LookupGuestOrderDto,
    ip: string,
  ): Promise<Booking> {
    const codeKey = `guest-lookup:code:${bookingCode}`;
    const ipKey = `guest-lookup:ip:${ip}`;
    const [codeFails, ipFails] = await Promise.all([
      this.redisService.get(codeKey),
      this.redisService.get(ipKey),
    ]);
    if (
      Number(codeFails) >= MAX_FAILS_PER_CODE ||
      Number(ipFails) >= MAX_FAILS_PER_IP
    ) {
      throw new CustomException(
        HttpStatus.TOO_MANY_REQUESTS,
        'LOOKUP_LOCKED',
        'Bạn đã nhập sai nhiều lần, vui lòng thử lại sau 15 phút',
      );
    }

    const contactWhere = contact.includes('@')
      ? { guestEmail: contact.toLowerCase() }
      : { guestPhone: normalizeVietnamPhone(contact) };
    const booking = await this.findBooking({ bookingCode, ...contactWhere });
    if (!booking) {
      await Promise.all(
        [codeKey, ipKey].map((key) =>
          this.redisService.incrementWithTtl(key, LOOKUP_LOCK_SECONDS),
        ),
      );
      throw this.notFound();
    }
    return booking;
  }

  private findBooking(
    where: FindOptionsWhere<Booking>,
  ): Promise<Booking | null> {
    return this.dataSource.getRepository(Booking).findOne({
      where,
      relations: [
        'showtime',
        'showtime.movie',
        'showtime.room',
        'showtime.room.cinema',
        'tickets',
        'tickets.seat',
        'bookingConcessions',
        'bookingConcessions.product',
      ],
    });
  }

  private notFound(): CustomException {
    return new CustomException(
      HttpStatus.NOT_FOUND,
      'BOOKING_NOT_FOUND',
      'Không tìm thấy vé khớp với thông tin đã nhập',
    );
  }

  /** Chỉ trả những gì khách cần, không trả nguyên bản ghi trong database. */
  private async toResponse(
    booking: Booking,
  ): Promise<ApiResponse<IGuestOrder>> {
    const [refunds, scheduleChange] = await Promise.all([
      this.dataSource.getRepository(Refund).find({
        where: { bookingId: booking.id },
        select: [
          'id',
          'method',
          'amount',
          'reason',
          'status',
          'refundCode',
          'refundedAt',
          'createdAt',
        ],
        order: { id: 'ASC' },
      }),
      this.dataSource
        .getRepository(ScheduleChange)
        .findOne({ where: { bookingId: booking.id } }),
    ]);
    const { showtime } = booking;
    const isPaid = booking.status === EBookingStatus.PAID;
    return new ApiResponse(true, 'Lấy thông tin vé thành công', {
      bookingId: booking.id,
      bookingCode: booking.bookingCode,
      status: booking.status,
      customerName: booking.guestName,
      movieTitle: showtime.movie.title,
      cinemaName: showtime.room.cinema.name,
      cinemaAddress: showtime.room.cinema.address,
      roomName: showtime.room.name,
      publicStartTime: showtime.publicStartTime,
      seatLabels: booking.seatLabels,
      totalAmount: booking.totalAmount,
      expiredAt: booking.expiredAt,
      concessions: booking.bookingConcessions.map((item) => ({
        name: item.product?.name ?? 'Bắp nước',
        quantity: item.quantity,
      })),
      concessionsDeliveredAt: booking.concessionsDeliveredAt,
      tickets: [...booking.tickets]
        .sort((a, b) => a.id - b.id)
        .map((ticket) => ({
          id: ticket.id,
          seatLabel:
            ticket.seat.label || `${ticket.seat.row}${ticket.seat.number}`,
          audienceType: ticket.audienceType,
          status: ticket.status,
          isCheckedIn: ticket.isCheckedIn,
          qrCode:
            isPaid &&
            ticket.status === ETicketStatus.ACTIVE &&
            !ticket.isCheckedIn
              ? ticket.qrCode
              : null,
        })),
      refunds,
      scheduleChange,
    });
  }
}
