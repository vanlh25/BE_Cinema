import type { BookingActor } from '../../core/security/guest/booking-actor';
import {
  getBookingContact,
  isBookingOwner,
} from '../booking/utils/booking-owner';
import { normalizeVietnamPhone } from '../booking/utils/vietnam-phone';
import { User } from '../users/entities/user.entity';
import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { randomBytes } from 'crypto';
import { DataSource, EntityManager, In, Repository } from 'typeorm';
import { ApiResponse } from '../../core/dto/ApiResponse.dto';
import { PaginationQueryDto } from '../../core/dto/pagination-query.dto';
import { CustomException } from '../../core/exceptions/custom.exception';
import { IAuthenticatedUser } from '../../core/security/jwt/jwt-payload.interface';
import {
  assertCinemaScope,
  canOperateCinema,
  getStaffCinemaId,
} from '../../core/security/roles/staff-scope';
import { Booking } from '../booking/entities/booking.entity';
import { SeatHold } from '../booking/entities/seat-hold.entity';
import { EBookingStatus, ESeatHoldStatus } from '../booking/enums/booking.enum';
import { ERoomType } from '../cinema/enums/cinema.enum';
import { ENotificationType } from '../notification/enums/notification.enum';
import { Showtime } from '../showtime/entities/showtime.entity';
import { EShowtimeStatus } from '../showtime/enums/EShowTimeStatus.enum';
import { EUserRole } from '../users/enums/user.enum';
import { BookingConcession } from '../booking/entities/booking-concession.entity';
import {
  CheckInOrderDto,
  CheckInTicketDto,
  GetCheckInHistoryQueryDto,
} from './dto/ticket-checkin.dto';
import {
  BulkCreateTicketPriceDto,
  CreateTicketPriceDto,
  UpdateTicketPriceDto,
} from './dto/ticket-price.dto';
import { AUDIENCE_LABELS, EAudienceType } from '../pricing/enums/pricing.enum';
import { TicketPrice } from './entities/ticket-price.entity';
import { Ticket } from './entities/ticket.entity';
import { EDayType, ETicketStatus } from './enums/ticket.enum';

export interface ICheckInSummary {
  totalTickets: number;
  checkedInCount: number;
  pendingCount: number;
}

export interface ICheckInHistoryResponse {
  summary: ICheckInSummary;
  items: Ticket[];
}

export interface ITicketLookupResponse {
  lookupType: 'TICKET' | 'BOOKING' | 'PHONE';
  // Trống khi tra theo số điện thoại vì chưa chọn đơn
  bookingId: number | null;
  bookingCode: string;
  bookingStatus: EBookingStatus | null;
  tickets: Ticket[];
  // Số vé còn soát được của cả đơn, để mời nhân viên soát chung khi chỉ quét một vé
  pendingTicketCount: number;
  concessions: Array<{ name: string; quantity: number }>;
  concessionsDeliveredAt: Date | null;
  hasEmail: boolean;
  // Chỉ có khi tra theo số điện thoại: các đơn để nhân viên chọn
  orders?: IPhoneOrder[];
}

export interface IPhoneOrder {
  bookingCode: string;
  customerName: string;
  movieTitle: string;
  publicStartTime: Date;
  seatLabels: string | null;
}

const VIETNAM_TIMEZONE = 'Asia/Ho_Chi_Minh';
// Cho phép soát vé trước giờ bắt đầu suất chiếu tối đa 60 phút
const PHONE_LOOKUP_REGEX = /^0\d{9}$/;
const MAX_PHONE_ORDERS = 20;
const CHECKIN_EARLY_MINUTES = 60;
const FALLBACK_SHOWTIME_DURATION_MS = 3 * 60 * 60 * 1000;

@Injectable()
export class TicketService {
  private readonly logger = new Logger(TicketService.name);

  constructor(
    @InjectRepository(TicketPrice)
    private readonly ticketPriceRepository: Repository<TicketPrice>,
    @InjectRepository(Ticket)
    private readonly ticketRepository: Repository<Ticket>,
    @InjectRepository(Booking)
    private readonly bookingRepository: Repository<Booking>,
    @InjectDataSource()
    private readonly dataSource: DataSource,
    private readonly eventEmitter: EventEmitter2,
  ) {}

  // ─── TICKET PRICE MANAGEMENT (ADMIN) ──────────────────────────────────

  async createTicketPrice(
    dto: CreateTicketPriceDto,
  ): Promise<ApiResponse<TicketPrice>> {
    const existing = await this.ticketPriceRepository.findOne({
      where: {
        roomType: dto.roomType,
        dayType: dto.dayType,
      },
    });
    if (existing) {
      throw new CustomException(
        HttpStatus.CONFLICT,
        'TICKET_PRICE_EXISTS',
        'Giá vé cho loại phòng và loại ngày này đã tồn tại',
      );
    }

    const ticketPrice = this.ticketPriceRepository.create(dto);
    const saved = await this.ticketPriceRepository.save(ticketPrice);
    return new ApiResponse(true, 'Tạo giá vé thành công', saved);
  }

  async bulkCreateTicketPrices(
    dto: BulkCreateTicketPriceDto,
  ): Promise<ApiResponse<TicketPrice[]>> {
    const saved = await this.dataSource.transaction(async (manager) => {
      const results: TicketPrice[] = [];
      for (const item of dto.prices) {
        const existing = await manager.findOne(TicketPrice, {
          where: {
            roomType: item.roomType,
            dayType: item.dayType,
          },
        });
        if (existing) {
          existing.price = item.price;
          results.push(await manager.save(TicketPrice, existing));
        } else {
          const created = manager.create(TicketPrice, {
            roomType: item.roomType,
            dayType: item.dayType,
            price: item.price,
          });
          results.push(await manager.save(TicketPrice, created));
        }
      }
      return results;
    });

    return new ApiResponse(true, 'Cấu hình giá vé thành công', saved);
  }

  async getTicketPrices(): Promise<ApiResponse<TicketPrice[]>> {
    const prices = await this.ticketPriceRepository.find({
      order: { roomType: 'ASC', dayType: 'ASC' },
    });
    return new ApiResponse(true, 'Lấy danh sách giá vé thành công', prices);
  }

  async updateTicketPrice(
    id: number,
    dto: UpdateTicketPriceDto,
  ): Promise<ApiResponse<TicketPrice>> {
    const ticketPrice = await this.ticketPriceRepository.findOne({
      where: { id },
    });
    if (!ticketPrice) {
      throw new CustomException(
        HttpStatus.NOT_FOUND,
        'TICKET_PRICE_NOT_FOUND',
        'Không tìm thấy cấu hình giá vé',
      );
    }

    const nextRoomType = dto.roomType ?? ticketPrice.roomType;
    const nextDayType = dto.dayType ?? ticketPrice.dayType;

    // Kiểm tra trùng cặp (roomType, dayType) nếu admin đổi loại phòng hoặc loại ngày
    if (
      nextRoomType !== ticketPrice.roomType ||
      nextDayType !== ticketPrice.dayType
    ) {
      const conflict = await this.ticketPriceRepository.findOne({
        where: { roomType: nextRoomType, dayType: nextDayType },
      });
      if (conflict && conflict.id !== id) {
        throw new CustomException(
          HttpStatus.CONFLICT,
          'TICKET_PRICE_EXISTS',
          'Đã tồn tại bảng giá khác cho loại phòng và loại ngày này',
        );
      }
    }

    ticketPrice.roomType = nextRoomType;
    ticketPrice.dayType = nextDayType;
    if (dto.price !== undefined) {
      ticketPrice.price = dto.price;
    }

    const updated = await this.ticketPriceRepository.save(ticketPrice);
    return new ApiResponse(true, 'Cập nhật giá vé thành công', updated);
  }

  async deleteTicketPrice(id: number): Promise<ApiResponse<null>> {
    const ticketPrice = await this.ticketPriceRepository.findOne({
      where: { id },
    });
    if (!ticketPrice) {
      throw new CustomException(
        HttpStatus.NOT_FOUND,
        'TICKET_PRICE_NOT_FOUND',
        'Không tìm thấy cấu hình giá vé',
      );
    }

    await this.dataSource.transaction(async (manager) => {
      // Bước 1: Khóa dòng giá để không có đơn mới nào kịp chốt mức giá này trong lúc xóa
      await manager.findOne(TicketPrice, {
        where: { id },
        lock: { mode: 'pessimistic_write' },
      });

      // Bước 2: Vé đã xuất và đơn đang chờ trả tiền đều còn cần mức giá này
      const usedTicketCount = await manager.count(Ticket, {
        where: { ticketPriceId: id },
      });
      if (usedTicketCount > 0) {
        throw new CustomException(
          HttpStatus.CONFLICT,
          'TICKET_PRICE_IN_USE',
          'Không thể xóa mức giá đã được sử dụng để xuất vé',
        );
      }
      const pendingSeatCount = await manager.count(SeatHold, {
        where: {
          ticketPriceId: id,
          booking: { status: EBookingStatus.PENDING },
        },
      });
      if (pendingSeatCount > 0) {
        throw new CustomException(
          HttpStatus.CONFLICT,
          'TICKET_PRICE_IN_USE',
          'Có đơn đang chờ thanh toán theo mức giá này, vui lòng thử lại sau vài phút',
        );
      }
      await manager.delete(TicketPrice, { id });
    });
    return new ApiResponse(true, 'Xóa giá vé thành công', null);
  }

  // ─── ONLINE TICKET CHECK-IN (STAFF / ADMIN) ───────────────────────────

  /**
   * Soát vé trực tuyến theo mã QR bằng PostgreSQL Transaction + pessimistic_write lock
   * chống quét trùng đồng thời, đồng thời kiểm tra đơn PAID, khung giờ chiếu và rạp trực.
   *
   * @param qrCode Mã QR trên vé điện tử (TKT-...)
   * @param staffId ID nhân viên thực hiện soát vé lấy từ JWT
   * @param dto Tùy chọn cinemaId nơi nhân viên đang trực soát vé
   * @returns Thông tin vé sau khi chuyển trạng thái USED và ghi nhận nhân viên soát
   */
  async checkInByQrCode(
    qrCode: string,
    staffId: number,
    dto?: CheckInTicketDto,
  ): Promise<ApiResponse<Ticket>> {
    const normalizedQrCode = qrCode.trim();

    if (normalizedQrCode.toUpperCase().startsWith('BK')) {
      throw new CustomException(
        HttpStatus.BAD_REQUEST,
        'BOOKING_CODE_SCANNED',
        'Đây là mã đơn đặt vé, không phải mã QR từng vé. Vui lòng quét mã bắt đầu bằng TKT-.',
      );
    }

    let checkedInTicketId = 0;

    // Bước 1: Mở PostgreSQL Transaction và khóa dòng vé bằng pessimistic_write chống quét trùng đồng thời
    await this.dataSource.transaction(async (manager) => {
      const lockedTicket = await manager.findOne(Ticket, {
        where: { qrCode: normalizedQrCode },
        lock: { mode: 'pessimistic_write' },
      });

      if (!lockedTicket) {
        throw new CustomException(
          HttpStatus.NOT_FOUND,
          'TICKET_NOT_FOUND',
          'Không tìm thấy vé tương ứng với mã QR này',
        );
      }

      // Bước 2: Kiểm tra trạng thái đã soát hoặc đã hủy ngay sau khi giữ khóa ghi
      if (
        lockedTicket.isCheckedIn ||
        lockedTicket.status === ETicketStatus.USED
      ) {
        const checkedAtText = lockedTicket.checkedInAt
          ? new Date(lockedTicket.checkedInAt).toLocaleString('vi-VN', {
              timeZone: VIETNAM_TIMEZONE,
            })
          : 'trước đó';
        throw new CustomException(
          HttpStatus.CONFLICT,
          'TICKET_ALREADY_CHECKED_IN',
          `Vé này đã được soát vào lúc ${checkedAtText}`,
        );
      }

      if (lockedTicket.status !== ETicketStatus.ACTIVE) {
        throw new CustomException(
          HttpStatus.BAD_REQUEST,
          'TICKET_NOT_ACTIVE',
          'Vé không còn hiệu lực để soát vào rạp',
        );
      }

      // Bước 3: Kiểm tra đơn đã trả tiền, đúng giờ và đúng rạp
      const booking = await manager.findOne(Booking, {
        where: { id: lockedTicket.bookingId },
      });
      await this.assertCheckInAllowed(
        manager,
        booking,
        lockedTicket.showtimeId,
        staffId,
        dto?.cinemaId,
      );

      // Giá đã giảm theo đối tượng nên phải xem giấy tờ trước, vé chưa bị đánh dấu là đã dùng
      if (
        lockedTicket.audienceType !== EAudienceType.ADULT &&
        !dto?.isIdChecked
      ) {
        throw new CustomException(
          HttpStatus.CONFLICT,
          'ID_CHECK_REQUIRED',
          `Đây là vé ${AUDIENCE_LABELS[lockedTicket.audienceType].toLowerCase()}. Hãy kiểm tra giấy tờ của khách trước khi cho vào`,
        );
      }

      // Bước 4: Đánh dấu vé đã soát (USED), ghi mốc thời gian và nhân viên soát vé
      lockedTicket.isCheckedIn = true;
      lockedTicket.checkedInAt = new Date();
      lockedTicket.status = ETicketStatus.USED;
      lockedTicket.checkedInByStaffId = staffId;

      await manager.save(Ticket, lockedTicket);
      checkedInTicketId = lockedTicket.id;
    });

    // Bước 5: Nạp đầy đủ chi tiết vé sau khi commit và gửi thông báo cho khách hàng
    const checkedInTicket = await this.ticketRepository.findOne({
      where: { id: checkedInTicketId },
      relations: this.getTicketDetailRelations(),
    });

    if (!checkedInTicket) {
      throw new CustomException(
        HttpStatus.NOT_FOUND,
        'TICKET_NOT_FOUND',
        'Không tìm thấy thông tin vé sau khi soát',
      );
    }

    if (checkedInTicket.booking?.userId) {
      this.eventEmitter.emit('notification.create', {
        userId: checkedInTicket.booking.userId,
        subject: 'Soát vé thành công',
        content: `Vé của bạn cho phim "${checkedInTicket.showtime?.movie?.title}" tại ${checkedInTicket.showtime?.room?.name} đã được soát thành công. Chúc bạn xem phim vui vẻ!`,
        type: ENotificationType.SYSTEM,
        link: '/profile',
      });
    }

    this.logger.log(
      `Staff #${staffId} đã soát vé thành công: ${normalizedQrCode}`,
    );
    return new ApiResponse(true, 'Soát vé thành công', checkedInTicket);
  }

  /**
   * Soát nhiều vé của một đơn trong một lần, hoặc tất cả cùng thành công hoặc không vé nào bị đánh dấu.
   *
   * @param bookingCode Mã đơn đặt vé
   * @param staffId Nhân viên soát vé lấy từ JWT
   * @param dto Các vé cần soát (bỏ trống là mọi vé còn lại) và xác nhận đã xem giấy tờ
   * @returns Toàn bộ vé của đơn sau khi soát
   * @throws CustomException (409) Khi đơn không còn vé nào để soát hoặc chưa xem giấy tờ của vé giảm giá
   */
  async checkInOrder(
    bookingCode: string,
    staffId: number,
    dto: CheckInOrderDto,
  ): Promise<ApiResponse<Ticket[]>> {
    const { booking, count } = await this.dataSource.transaction(
      async (manager) => {
        // Bước 1: Khóa đơn trước rồi mới khóa vé, cùng thứ tự với luồng hủy suất và hoàn tiền
        const lockedBooking = await manager.findOne(Booking, {
          where: { bookingCode: bookingCode.trim() },
          lock: { mode: 'pessimistic_write' },
        });
        if (!lockedBooking) {
          throw new CustomException(
            HttpStatus.NOT_FOUND,
            'BOOKING_NOT_FOUND',
            'Không tìm thấy đơn đặt vé với mã này',
          );
        }
        await this.assertCheckInAllowed(
          manager,
          lockedBooking,
          lockedBooking.showtimeId,
          staffId,
        );
        const tickets = await manager.find(Ticket, {
          where: { bookingId: lockedBooking.id },
          order: { id: 'ASC' },
          lock: { mode: 'pessimistic_write' },
        });

        // Bước 2: Chỉ giữ vé được chọn và còn soát được
        const { ticketIds } = dto;
        if (ticketIds?.some((id) => !tickets.some((t) => t.id === id))) {
          throw new CustomException(
            HttpStatus.BAD_REQUEST,
            'TICKET_NOT_IN_ORDER',
            'Có vé không thuộc đơn này, vui lòng tra cứu lại',
          );
        }
        const pending = tickets.filter(
          (ticket) =>
            this.isPending(ticket) &&
            (!ticketIds || ticketIds.includes(ticket.id)),
        );
        if (pending.length === 0) {
          throw new CustomException(
            HttpStatus.CONFLICT,
            'TICKET_ALREADY_CHECKED_IN',
            'Các vé này đã được soát hoặc không còn hiệu lực',
          );
        }
        const discounted = pending.filter(
          (ticket) => ticket.audienceType !== EAudienceType.ADULT,
        );
        if (discounted.length > 0 && !dto.isIdChecked) {
          throw new CustomException(
            HttpStatus.CONFLICT,
            'ID_CHECK_REQUIRED',
            `Có ${discounted.length} vé học sinh, sinh viên hoặc trẻ em. Hãy kiểm tra giấy tờ của khách trước khi cho vào`,
          );
        }

        // Bước 3: Đánh dấu cả nhóm bằng một lệnh
        await manager.update(
          Ticket,
          { id: In(pending.map((ticket) => ticket.id)) },
          {
            isCheckedIn: true,
            checkedInAt: new Date(),
            status: ETicketStatus.USED,
            checkedInByStaffId: staffId,
          },
        );
        return { booking: lockedBooking, count: pending.length };
      },
    );

    const tickets = await this.ticketRepository.find({
      where: { bookingId: booking.id },
      relations: this.getTicketDetailRelations(),
      order: { id: 'ASC' },
    });
    if (booking.userId) {
      const showtime = tickets[0]?.showtime;
      this.eventEmitter.emit('notification.create', {
        userId: booking.userId,
        subject: 'Soát vé thành công',
        content: `${count} vé của bạn cho phim "${showtime?.movie?.title}" tại ${showtime?.room?.name} đã được soát thành công. Chúc bạn xem phim vui vẻ!`,
        type: ENotificationType.SYSTEM,
        link: '/profile',
      });
    }
    this.logger.log(
      `Staff #${staffId} đã soát ${count} vé của đơn ${booking.bookingCode}`,
    );
    return new ApiResponse(true, `Đã soát ${count} vé`, tickets);
  }

  // ─── CUSTOMER & STAFF TICKET QUERIES (CHỐNG IDOR) ─────────────────────

  /**
   * Lấy danh sách vé điện tử có phân trang của chính khách hàng đang đăng nhập.
   */
  async getMyTickets(
    userId: number,
    query: PaginationQueryDto,
  ): Promise<ApiResponse<Ticket[]>> {
    const { page, pageSize } = query;
    const skip = (page - 1) * pageSize;

    const [tickets, totalItems] = await this.ticketRepository
      .createQueryBuilder('ticket')
      .innerJoinAndSelect('ticket.booking', 'booking')
      .leftJoinAndSelect('ticket.seat', 'seat')
      .leftJoinAndSelect('ticket.showtime', 'showtime')
      .leftJoinAndSelect('showtime.movie', 'movie')
      .leftJoinAndSelect('showtime.room', 'room')
      .leftJoinAndSelect('room.cinema', 'cinema')
      .where('booking.userId = :userId', { userId })
      .orderBy('ticket.createdAt', 'DESC')
      // Vé nhiều ghế được tạo cùng lúc; ID giữ thứ tự ổn định giữa các trang.
      .addOrderBy('ticket.id', 'DESC')
      .skip(skip)
      .take(pageSize)
      .getManyAndCount();

    const totalPages = Math.ceil(totalItems / pageSize);
    return new ApiResponse(
      true,
      'Lấy danh sách vé của bạn thành công',
      tickets,
      { page, pageSize, totalItems, totalPages },
    );
  }

  /**
   * Xem danh sách vé & mã QR thuộc 1 đơn đặt vé cụ thể (kiểm tra quyền sở hữu chống IDOR).
   */
  async getTicketsByBooking(
    bookingId: number,
    currentUser: BookingActor,
  ): Promise<ApiResponse<Ticket[]>> {
    const booking = await this.bookingRepository.findOne({
      where: { id: bookingId },
      relations: ['showtime', 'showtime.room'],
    });
    if (!booking) {
      throw new CustomException(
        HttpStatus.NOT_FOUND,
        'BOOKING_NOT_FOUND',
        'Không tìm thấy đơn đặt vé',
      );
    }

    this.assertCanAccessBooking(
      booking,
      currentUser,
      booking.showtime?.room?.cinemaId,
    );

    const tickets = await this.ticketRepository.find({
      where: { bookingId },
      relations: this.getTicketDetailRelations(),
      order: { id: 'ASC' },
    });

    return new ApiResponse(
      true,
      'Lấy danh sách vé theo đơn đặt thành công',
      tickets,
    );
  }

  /**
   * Xem chi tiết 1 vé điện tử kèm mã QR (kiểm tra quyền sở hữu chống IDOR).
   */
  async getTicketById(
    ticketId: number,
    currentUser: IAuthenticatedUser,
  ): Promise<ApiResponse<Ticket>> {
    const ticket = await this.ticketRepository.findOne({
      where: { id: ticketId },
      relations: this.getTicketDetailRelations(),
    });

    if (!ticket) {
      throw new CustomException(
        HttpStatus.NOT_FOUND,
        'TICKET_NOT_FOUND',
        'Không tìm thấy vé',
      );
    }

    this.assertCanAccessBooking(
      ticket.booking,
      currentUser,
      ticket.showtime?.room?.cinemaId,
    );
    return new ApiResponse(true, 'Lấy chi tiết vé thành công', ticket);
  }

  /**
   * Tra cứu nhanh thông tin vé theo mã QR (TKT-...) hoặc theo mã đơn đặt vé (BK-...) cho Staff/Admin.
   */
  async lookupByCode(
    code: string,
    staff: IAuthenticatedUser,
  ): Promise<ApiResponse<ITicketLookupResponse>> {
    const normalizedCode = code.trim();
    const phone = normalizeVietnamPhone(normalizedCode);
    if (PHONE_LOOKUP_REGEX.test(phone)) {
      return this.lookupByPhone(phone, staff);
    }

    if (normalizedCode.toUpperCase().startsWith('BK')) {
      const booking = await this.bookingRepository.findOne({
        where: { bookingCode: normalizedCode },
        relations: ['showtime', 'showtime.room', 'user'],
      });
      if (!booking) {
        throw new CustomException(
          HttpStatus.NOT_FOUND,
          'BOOKING_NOT_FOUND',
          'Không tìm thấy đơn đặt vé với mã này',
        );
      }
      assertCinemaScope(staff, booking.showtime?.room?.cinemaId);

      const tickets = await this.ticketRepository.find({
        where: { bookingId: booking.id },
        relations: this.getTicketDetailRelations(),
        order: { id: 'ASC' },
      });

      return new ApiResponse(true, 'Tra cứu đơn đặt vé thành công', {
        lookupType: 'BOOKING',
        ...(await this.describeOrder(booking)),
        tickets,
      });
    }

    const ticket = await this.ticketRepository.findOne({
      where: { qrCode: normalizedCode },
      relations: this.getTicketDetailRelations(),
    });

    if (!ticket) {
      throw new CustomException(
        HttpStatus.NOT_FOUND,
        'TICKET_NOT_FOUND',
        'Không tìm thấy vé với mã QR này',
      );
    }
    assertCinemaScope(staff, ticket.showtime?.room?.cinemaId);

    return new ApiResponse(true, 'Tra cứu thông tin vé thành công', {
      lookupType: 'TICKET',
      ...(await this.describeOrder(ticket.booking)),
      tickets: [ticket],
    });
  }

  /** Các đơn đã trả tiền của một số điện thoại, suất chưa chiếu xong, trong phạm vi rạp của nhân viên. */
  private async lookupByPhone(
    phone: string,
    staff: IAuthenticatedUser,
  ): Promise<ApiResponse<ITicketLookupResponse>> {
    const cinemaId = getStaffCinemaId(staff);
    const builder = this.bookingRepository
      .createQueryBuilder('booking')
      .leftJoinAndSelect('booking.user', 'customer')
      .innerJoinAndSelect('booking.showtime', 'showtime')
      .innerJoinAndSelect('showtime.movie', 'movie')
      .innerJoinAndSelect('showtime.room', 'room')
      .where('booking.status = :paid', { paid: EBookingStatus.PAID })
      .andWhere('showtime.movieEndTime > :now', { now: new Date() })
      // Số trong hồ sơ tài khoản có thể được nhập kèm khoảng trắng, gạch hoặc +84
      .andWhere(
        `(booking.guestPhone = :phone OR regexp_replace(regexp_replace(customer.phone, '[^0-9]', '', 'g'), '^84', '0') = :phone)`,
        { phone },
      )
      .orderBy('showtime.publicStartTime', 'ASC')
      .addOrderBy('booking.id', 'ASC')
      .take(MAX_PHONE_ORDERS);
    if (cinemaId !== null) {
      builder.andWhere('room.cinemaId = :cinemaId', { cinemaId });
    }
    const bookings = await builder.getMany();
    if (bookings.length === 0) {
      throw new CustomException(
        HttpStatus.NOT_FOUND,
        'BOOKING_NOT_FOUND',
        'Không có vé sắp chiếu nào của số điện thoại này tại rạp',
      );
    }
    return new ApiResponse(true, 'Tra cứu theo số điện thoại thành công', {
      lookupType: 'PHONE',
      bookingId: null,
      bookingCode: '',
      bookingStatus: null,
      tickets: [],
      pendingTicketCount: 0,
      concessions: [],
      concessionsDeliveredAt: null,
      hasEmail: false,
      orders: bookings.map((booking) => ({
        bookingCode: booking.bookingCode,
        customerName: getBookingContact(booking)?.name ?? 'Khách',
        movieTitle: booking.showtime.movie.title,
        publicStartTime: booking.showtime.publicStartTime,
        seatLabels: booking.seatLabels,
      })),
    });
  }

  /**
   * Tra cứu danh sách và lịch sử soát vé cho Staff/Admin theo suất chiếu, rạp, mã đơn hoặc trạng thái soát,
   * trả kèm thống kê tổng số vé / đã soát / chưa soát.
   */
  async getCheckInHistory(
    query: GetCheckInHistoryQueryDto,
    staff: IAuthenticatedUser,
  ): Promise<ApiResponse<ICheckInHistoryResponse>> {
    const { page, pageSize, showtimeId, bookingCode, isCheckedIn } = query;
    // Nhân viên luôn bị giới hạn ở rạp mình, kể cả khi tự đổi tham số trên địa chỉ
    const cinemaId = getStaffCinemaId(staff) ?? query.cinemaId;
    const skip = (page - 1) * pageSize;

    // Xây dựng điều kiện nền chung (chưa lọc theo isCheckedIn) để tính thống kê tổng chính xác
    const baseQb = this.ticketRepository
      .createQueryBuilder('ticket')
      .innerJoinAndSelect('ticket.booking', 'booking')
      .leftJoinAndSelect('booking.user', 'customer')
      .leftJoinAndSelect('ticket.seat', 'seat')
      .leftJoinAndSelect('ticket.checkedInByStaff', 'staff')
      .innerJoinAndSelect('ticket.showtime', 'showtime')
      .leftJoinAndSelect('showtime.movie', 'movie')
      .innerJoinAndSelect('showtime.room', 'room')
      .leftJoinAndSelect('room.cinema', 'cinema')
      .where('booking.status = :paidStatus', {
        paidStatus: EBookingStatus.PAID,
      });

    if (showtimeId) {
      baseQb.andWhere('ticket.showtimeId = :showtimeId', { showtimeId });
    }
    if (cinemaId) {
      baseQb.andWhere('room.cinemaId = :cinemaId', { cinemaId });
    }
    if (bookingCode && bookingCode.trim().length > 0) {
      const escapedCode = bookingCode
        .trim()
        .replace(/[\\%_]/g, (char) => `\\${char}`);
      baseQb.andWhere(
        `(booking.bookingCode ILIKE :keyword ESCAPE '\\' OR booking.guestPhone LIKE :keyword ESCAPE '\\' OR customer.phone LIKE :keyword ESCAPE '\\')`,
        { keyword: `%${escapedCode}%` },
      );
    }

    // Tính số lượng tổng vé và vé đã soát bằng 1 truy vấn aggregate nhẹ trên PostgreSQL
    const summaryRaw = await baseQb
      .clone()
      .select('COUNT(ticket.id)', 'totalTickets')
      .addSelect(
        'SUM(CASE WHEN ticket.isCheckedIn = true THEN 1 ELSE 0 END)',
        'checkedInCount',
      )
      .getRawOne<{ totalTickets: string; checkedInCount: string | null }>();

    const totalTickets = Number(summaryRaw?.totalTickets) || 0;
    const checkedInCount = Number(summaryRaw?.checkedInCount) || 0;

    if (isCheckedIn !== undefined) {
      baseQb.andWhere('ticket.isCheckedIn = :isCheckedIn', { isCheckedIn });
    }

    const [items, totalItems] = await baseQb
      .orderBy('ticket.checkedInAt', 'DESC', 'NULLS LAST')
      .addOrderBy('ticket.id', 'DESC')
      .skip(skip)
      .take(pageSize)
      .getManyAndCount();

    const totalPages = Math.ceil(totalItems / pageSize);
    return new ApiResponse(
      true,
      'Lấy lịch sử soát vé thành công',
      {
        summary: {
          totalTickets,
          checkedInCount,
          pendingCount: Math.max(totalTickets - checkedInCount, 0),
        },
        items,
      },
      { page, pageSize, totalItems, totalPages },
    );
  }

  // ─── TICKET GENERATION (IDEMPOTENT, TRONG TRANSACTION CỦA PAYMENT) ────

  /**
   * Xuất vé điện tử kèm mã QR bảo mật ngay bên trong PostgreSQL Transaction của thanh toán.
   * Thao tác hoàn toàn idempotent: nếu đơn đã được xuất vé trước đó sẽ trả lại danh sách vé hiện có.
   *
   * @param manager EntityManager của transaction thanh toán hiện hành
   * @param booking Đơn hàng đã được khóa ghi (pessimistic_write)
   * @returns Danh sách vé đã lưu kèm thông tin ghế
   */
  async generateTicketsWithManager(
    manager: EntityManager,
    booking: Booking,
  ): Promise<Ticket[]> {
    // Bước 1: Đảm bảo idempotency nếu webhook/IPN chạy lặp lại
    const existingTickets = await manager.find(Ticket, {
      where: { bookingId: booking.id },
      relations: ['seat'],
      order: { id: 'ASC' },
    });
    if (existingTickets.length > 0) {
      return existingTickets;
    }

    // Bước 2: Tải danh sách ghế CONFIRMED và thông tin suất chiếu trong cùng transaction
    const [seatHolds, showtime] = await Promise.all([
      manager.find(SeatHold, {
        where: { bookingId: booking.id, status: ESeatHoldStatus.CONFIRMED },
        relations: ['seat', 'seat.room'],
      }),
      booking.showtime
        ? Promise.resolve(booking.showtime)
        : manager.findOne(Showtime, { where: { id: booking.showtimeId } }),
    ]);

    if (seatHolds.length === 0) {
      throw new CustomException(
        HttpStatus.BAD_REQUEST,
        'NO_SEATS_TO_ISSUE',
        'Đơn đặt vé không có ghế hợp lệ để xuất vé',
      );
    }

    // Bước 3: Bảng giá chỉ còn dùng cho đơn tạo trước khi có giá chốt trên ghế
    const dayType = this.getVietnamDayType(
      showtime?.publicStartTime ?? new Date(),
    );
    const roomTypes = [
      ...new Set(
        seatHolds
          .map((hold) => hold.seat?.room?.roomType)
          .filter((rt): rt is ERoomType => Boolean(rt)),
      ),
    ];

    const ticketPrices = await manager.find(TicketPrice, {
      where: { roomType: In(roomTypes), dayType },
    });
    const priceByRoomType = new Map<ERoomType, TicketPrice>(
      ticketPrices.map((tp) => [tp.roomType, tp]),
    );

    // Bước 4: Khởi tạo danh sách vé với mã QR sinh từ crypto.randomBytes
    const newTickets: Ticket[] = seatHolds.map((hold) => {
      const roomType = hold.seat?.room?.roomType;
      const currentPrice = roomType ? priceByRoomType.get(roomType) : undefined;
      const price = hold.price ?? currentPrice?.price;
      const ticketPriceId = hold.ticketPriceId ?? currentPrice?.id;
      if (price === undefined || ticketPriceId === undefined) {
        throw new CustomException(
          HttpStatus.BAD_REQUEST,
          'TICKET_PRICE_NOT_FOUND',
          'Chưa cấu hình giá vé cho loại phòng và ngày chiếu này',
        );
      }

      return manager.create(Ticket, {
        bookingId: booking.id,
        seatId: hold.seatId,
        showtimeId: booking.showtimeId,
        ticketPriceId,
        audienceType: hold.audienceType,
        price,
        qrCode: this.generateSecureQrCode(),
        status: ETicketStatus.ACTIVE,
        isCheckedIn: false,
      });
    });

    const savedTickets = await manager.save(Ticket, newTickets);
    // Gắn lại object seat từ seatHolds để hàm gửi email QR phía sau dùng luôn không cần query thừa
    const seatById = new Map(seatHolds.map((hold) => [hold.seatId, hold.seat]));
    savedTickets.forEach((ticket) => {
      const seat = seatById.get(ticket.seatId);
      if (seat) {
        ticket.seat = seat;
      }
    });

    return savedTickets;
  }

  // ─── PRIVATE HELPERS ──────────────────────────────────────────────────

  private isPending(ticket: Ticket): boolean {
    return ticket.status === ETicketStatus.ACTIVE && !ticket.isCheckedIn;
  }

  /** Thông tin chung của đơn cho màn soát vé: bắp nước chưa giao và số vé còn lại. */
  private async describeOrder(
    booking: Booking,
  ): Promise<
    Pick<
      ITicketLookupResponse,
      | 'bookingId'
      | 'bookingCode'
      | 'bookingStatus'
      | 'pendingTicketCount'
      | 'concessions'
      | 'concessionsDeliveredAt'
      | 'hasEmail'
    >
  > {
    const [pendingTicketCount, concessions] = await Promise.all([
      this.ticketRepository.count({
        where: {
          bookingId: booking.id,
          status: ETicketStatus.ACTIVE,
          isCheckedIn: false,
        },
      }),
      this.dataSource.getRepository(BookingConcession).find({
        where: { bookingId: booking.id },
        relations: ['product'],
        order: { id: 'ASC' },
      }),
    ]);
    return {
      bookingId: booking.id,
      bookingCode: booking.bookingCode,
      bookingStatus: booking.status,
      pendingTicketCount,
      concessions: concessions.map((item) => ({
        name: item.product?.name ?? 'Bắp nước',
        quantity: item.quantity,
      })),
      concessionsDeliveredAt: booking.concessionsDeliveredAt,
      hasEmail: getBookingContact(booking) !== null,
    };
  }

  /**
   * Điều kiện chung để soát vé: đơn đã trả tiền, suất đang trong khung giờ soát và đúng rạp của nhân viên.
   *
   * @param cinemaId Rạp nhân viên đang trực, nếu có chỉ định
   */
  private async assertCheckInAllowed(
    manager: EntityManager,
    booking: Booking | null,
    showtimeId: number,
    staffId: number,
    cinemaId?: number,
  ): Promise<void> {
    if (booking?.status !== EBookingStatus.PAID) {
      throw new CustomException(
        HttpStatus.BAD_REQUEST,
        'BOOKING_NOT_PAID',
        'Đơn đặt vé chưa hoàn tất thanh toán hoặc đã bị hủy',
      );
    }
    const showtime = await manager.findOne(Showtime, {
      where: { id: showtimeId },
      relations: ['room', 'room.cinema', 'movie'],
    });
    if (!showtime) {
      throw new CustomException(
        HttpStatus.NOT_FOUND,
        'SHOWTIME_NOT_FOUND',
        'Không tìm thấy suất chiếu của vé này',
      );
    }
    if (
      showtime.status === EShowtimeStatus.CANCELLED ||
      showtime.status === EShowtimeStatus.COMPLETED
    ) {
      throw new CustomException(
        HttpStatus.BAD_REQUEST,
        'SHOWTIME_NOT_VALID_FOR_CHECKIN',
        'Suất chiếu của vé này đã kết thúc hoặc bị hủy',
      );
    }

    // Khung giờ soát vé hợp lệ [publicStartTime - 60 phút, movieEndTime]
    const nowMs = Date.now();
    const startMs = new Date(showtime.publicStartTime).getTime();
    const endMs = showtime.movieEndTime
      ? new Date(showtime.movieEndTime).getTime()
      : startMs + FALLBACK_SHOWTIME_DURATION_MS;
    if (nowMs < startMs - CHECKIN_EARLY_MINUTES * 60 * 1000) {
      throw new CustomException(
        HttpStatus.BAD_REQUEST,
        'CHECKIN_TOO_EARLY',
        `Chưa đến giờ mở cửa soát vé (chỉ mở trước giờ chiếu ${CHECKIN_EARLY_MINUTES} phút)`,
      );
    }
    if (nowMs > endMs) {
      throw new CustomException(
        HttpStatus.BAD_REQUEST,
        'CHECKIN_EXPIRED',
        'Suất chiếu của vé này đã kết thúc, không thể soát vé',
      );
    }

    if (cinemaId && showtime.room?.cinemaId !== cinemaId) {
      throw new CustomException(
        HttpStatus.BAD_REQUEST,
        'TICKET_WRONG_CINEMA',
        `Vé thuộc rạp "${showtime.room?.cinema?.name ?? 'khác'}", không khớp rạp hiện tại`,
      );
    }
    // Nhân viên chỉ soát vé của rạp được phân công; quản trị viên soát được mọi rạp
    const operator = await manager.findOne(User, { where: { id: staffId } });
    if (operator?.role !== EUserRole.STAFF) {
      return;
    }
    if (!operator.cinemaId) {
      throw new CustomException(
        HttpStatus.FORBIDDEN,
        'STAFF_CINEMA_NOT_ASSIGNED',
        'Tài khoản chưa được phân công rạp, vui lòng liên hệ quản lý',
      );
    }
    if (showtime.room?.cinemaId !== operator.cinemaId) {
      throw new CustomException(
        HttpStatus.BAD_REQUEST,
        'TICKET_WRONG_CINEMA',
        `Vé thuộc rạp "${showtime.room?.cinema?.name ?? 'khác'}", không thuộc rạp bạn phụ trách`,
      );
    }
  }

  private assertCanAccessBooking(
    booking: Booking,
    currentUser: BookingActor,
    cinemaId: number | undefined,
  ): void {
    if (
      !isBookingOwner(booking, currentUser) &&
      !canOperateCinema(currentUser, cinemaId)
    ) {
      throw new CustomException(
        HttpStatus.FORBIDDEN,
        'FORBIDDEN',
        'Bạn không có quyền xem thông tin vé này',
      );
    }
  }

  private getTicketDetailRelations(): string[] {
    return [
      'seat',
      'showtime',
      'showtime.movie',
      'showtime.room',
      'showtime.room.cinema',
      'booking',
      'booking.user',
      'checkedInByStaff',
    ];
  }

  private getVietnamDayType(dateInput: Date | string): EDayType {
    const weekday = new Intl.DateTimeFormat('en-US', {
      timeZone: VIETNAM_TIMEZONE,
      weekday: 'short',
    }).format(new Date(dateInput));

    return weekday === 'Sat' || weekday === 'Sun'
      ? EDayType.WEEKEND
      : EDayType.WEEKDAY;
  }

  private generateSecureQrCode(): string {
    return `TKT-${randomBytes(8).toString('hex').toUpperCase()}`;
  }
}
