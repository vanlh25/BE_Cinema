import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { OnEvent } from '@nestjs/event-emitter';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { ENV_VARS } from '../../../constants/env.constants';
import { ApiResponse } from '../../../core/dto/ApiResponse.dto';
import { CustomException } from '../../../core/exceptions/custom.exception';
import {
  BookingActor,
  isGuest,
} from '../../../core/security/guest/booking-actor';
import { canOperateCinema } from '../../../core/security/roles/staff-scope';
import {
  getBookingContact,
  getBookingPath,
} from '../../booking/utils/booking-owner';
import { Booking } from '../../booking/entities/booking.entity';
import {
  EBookingSource,
  EBookingStatus,
} from '../../booking/enums/booking.enum';
import { MailService } from '../../mails/mail.service';
import { Showtime } from '../../showtime/entities/showtime.entity';
import { Ticket } from '../../ticket/entities/ticket.entity';
import { ETicketStatus } from '../../ticket/enums/ticket.enum';
import { EUserRole } from '../../users/enums/user.enum';
import { ScheduleChange } from '../entities/schedule-change.entity';
import {
  ERefundReason,
  EScheduleAction,
  EScheduleChoice,
} from '../enums/payment.enum';
import { formatVietnamTime } from '../utils/format-vietnam-time';
import { RefundService } from './refund.service';

/** Báo khách khi suất chiếu đổi giờ và nhận lựa chọn giữ vé hoặc hoàn tiền. */
@Injectable()
export class ScheduleChangeService {
  private readonly logger = new Logger(ScheduleChangeService.name);

  constructor(
    @InjectRepository(ScheduleChange)
    private readonly changeRepository: Repository<ScheduleChange>,
    @InjectDataSource()
    private readonly dataSource: DataSource,
    private readonly refundService: RefundService,
    private readonly mailService: MailService,
    private readonly configService: ConfigService,
  ) {}

  /** Gửi email cho khách đã trả tiền; thông báo trong web do module thông báo gửi. */
  @OnEvent('showtime.changed')
  async emailCustomers(payload: { showtimeId: number }): Promise<void> {
    const changes = await this.changeRepository.find({
      where: {
        choice: EScheduleChoice.PENDING,
        booking: {
          showtimeId: payload.showtimeId,
          status: EBookingStatus.PAID,
        },
      },
      relations: [
        'booking',
        'booking.user',
        'booking.showtime',
        'booking.showtime.movie',
      ],
    });
    for (const change of changes) {
      const { booking } = change;
      const contact = getBookingContact(booking);
      if (!contact) {
        continue;
      }
      try {
        await this.mailService.sendNoticeEmail({
          toEmail: contact.email,
          customerName: contact.name,
          subject: `Suất chiếu đổi giờ - đơn ${booking.bookingCode}`,
          paragraphs: [
            'Suất chiếu bạn đã mua vé vừa được đổi giờ. Bạn có thể giữ vé để xem theo giờ mới, hoặc chọn hoàn tiền.',
            `Hãy chọn trước ${formatVietnamTime(change.deadline)}. Nếu bạn không chọn, vé vẫn được giữ và dùng cho giờ mới.`,
          ],
          details: [
            ['Mã đơn', booking.bookingCode],
            ['Phim', booking.showtime.movie.title],
            ['Giờ cũ', formatVietnamTime(change.oldStartTime)],
            ['Giờ mới', formatVietnamTime(change.newStartTime)],
          ],
          action: {
            label: 'Giữ vé hoặc hoàn tiền',
            url: `${this.getFrontendUrl()}${getBookingPath(booking)}`,
          },
        });
      } catch (error) {
        this.logger.error(
          `Không gửi được email đổi giờ cho đơn ${booking.bookingCode}`,
          error instanceof Error ? error.stack : undefined,
        );
      }
    }
  }

  /**
   * Ghi nhận khách giữ vé hoặc hoàn tiền sau khi suất chiếu đổi giờ.
   *
   * @param bookingId Đơn của khách
   * @param currentUser Người thao tác lấy từ JWT
   * @param action Giữ vé hoặc hoàn tiền
   * @throws CustomException (403) Khi không phải chủ đơn hoặc nhân viên với đơn tại quầy
   * @throws CustomException (409) Khi đã chọn, đã quá hạn hoặc vé đã soát
   */
  async choose(
    bookingId: number,
    currentUser: BookingActor,
    action: EScheduleAction,
  ): Promise<ApiResponse<null>> {
    const isRefund = action === EScheduleAction.REFUND;
    const closed = await this.dataSource.transaction(async (manager) => {
      // Bước 1: Khóa đơn để hai lần bấm hoặc việc hủy suất cùng lúc phải xếp hàng
      const booking = await manager.findOne(Booking, {
        where: { id: bookingId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!booking) {
        throw new CustomException(
          HttpStatus.NOT_FOUND,
          'BOOKING_NOT_FOUND',
          'Không tìm thấy đơn đặt vé',
        );
      }
      const showtime = await manager.findOne(Showtime, {
        where: { id: booking.showtimeId },
        relations: ['room'],
      });
      this.assertCanChoose(booking, currentUser, showtime?.room?.cinemaId);

      // Bước 2: Còn lựa chọn đang mở và chưa quá hạn
      const change = await manager.findOne(ScheduleChange, {
        where: { bookingId },
      });
      if (
        booking.status !== EBookingStatus.PAID ||
        change?.choice !== EScheduleChoice.PENDING
      ) {
        throw new CustomException(
          HttpStatus.CONFLICT,
          'SCHEDULE_CHOICE_CLOSED',
          'Đơn này không có lựa chọn nào đang chờ bạn',
        );
      }
      if (change.deadline.getTime() <= Date.now()) {
        throw new CustomException(
          HttpStatus.CONFLICT,
          'SCHEDULE_CHOICE_EXPIRED',
          'Đã quá hạn chọn, vé của bạn được giữ cho giờ chiếu mới',
        );
      }

      // Bước 3: Lưu lựa chọn, nếu hoàn tiền thì đóng đơn trong cùng transaction
      await manager.update(
        ScheduleChange,
        { id: change.id },
        {
          choice: isRefund ? EScheduleChoice.REFUNDED : EScheduleChoice.KEPT,
          decidedAt: new Date(),
        },
      );
      if (!isRefund) {
        return null;
      }
      const usedTickets = await manager.count(Ticket, {
        where: { bookingId, status: ETicketStatus.USED },
      });
      if (usedTickets > 0) {
        throw new CustomException(
          HttpStatus.CONFLICT,
          'TICKET_ALREADY_USED',
          'Đơn có vé đã soát nên không thể hoàn tiền',
        );
      }
      return this.refundService.closeBooking(
        manager,
        booking,
        ERefundReason.SCHEDULE_CHANGED,
      );
    });

    if (closed) {
      await this.refundService.releaseClosedSeats(closed);
    }
    return new ApiResponse(
      true,
      isRefund
        ? 'Đã hủy vé, tiền sẽ được hoàn lại cho bạn'
        : 'Đã giữ vé cho giờ chiếu mới',
      null,
    );
  }

  /** SECURITY: khách chỉ chọn cho đơn của mình; nhân viên chỉ làm thay với đơn bán tại quầy. */
  private assertCanChoose(
    booking: Booking,
    user: BookingActor,
    cinemaId: number | undefined,
  ): void {
    // Nhân viên tạo đơn không phải người mua nên không dùng isBookingOwner
    const isBuyer = isGuest(user)
      ? booking.guestSessionId === user.guestSessionId
      : booking.userId === user.id;
    const canActForCustomer =
      user.role === EUserRole.ADMIN ||
      (booking.source === EBookingSource.OFFLINE &&
        canOperateCinema(user, cinemaId));
    if (!isBuyer && !canActForCustomer) {
      throw new CustomException(
        HttpStatus.FORBIDDEN,
        'FORBIDDEN',
        'Bạn không có quyền thao tác với đơn đặt vé này',
      );
    }
  }

  private getFrontendUrl(): string {
    const raw =
      this.configService.get<string>(ENV_VARS.FRONTEND_URL) ||
      'http://localhost:5173';
    return raw.split(',')[0].trim();
  }
}
