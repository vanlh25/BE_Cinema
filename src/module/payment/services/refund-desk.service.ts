import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { ApiResponse } from '../../../core/dto/ApiResponse.dto';
import { CustomException } from '../../../core/exceptions/custom.exception';
import { getBookingContact } from '../../booking/utils/booking-owner';
import { Booking } from '../../booking/entities/booking.entity';
import { MailService } from '../../mails/mail.service';
import { ENotificationType } from '../../notification/enums/notification.enum';
import { CompleteRefundDto, GetRefundsQueryDto } from '../dto/refund.dto';
import { PaymentTransaction } from '../entities/payment-transaction.entity';
import { Payment } from '../entities/payment.entity';
import { Refund } from '../entities/refund.entity';
import { EPaymentStatus, ERefundStatus } from '../enums/payment.enum';

/** Việc của quản lý với các khoản hoàn: xem danh sách và ghi nhận đã trả tiền. */
@Injectable()
export class RefundDeskService {
  private readonly logger = new Logger(RefundDeskService.name);

  constructor(
    @InjectRepository(Refund)
    private readonly refundRepository: Repository<Refund>,
    @InjectDataSource()
    private readonly dataSource: DataSource,
    private readonly eventEmitter: EventEmitter2,
    private readonly mailService: MailService,
  ) {}

  /** Danh sách khoản hoàn có lọc và phân trang; khoản chờ lâu nhất đứng đầu khi lọc theo chờ hoàn. */
  async getRefunds(query: GetRefundsQueryDto): Promise<ApiResponse<Refund[]>> {
    const { page, pageSize, status, reason, method, search } = query;
    // Chỉ lấy cột cần hiển thị, tránh trả mật khẩu và dữ liệu riêng của khách
    const builder = this.refundRepository
      .createQueryBuilder('refund')
      .innerJoin('refund.booking', 'booking')
      .leftJoin('booking.user', 'customer')
      .leftJoin('booking.showtime', 'showtime')
      .leftJoin('showtime.movie', 'movie')
      .leftJoin('refund.processedBy', 'staff')
      .addSelect([
        'booking.id',
        'booking.bookingCode',
        'booking.status',
        'booking.guestName',
        'booking.guestEmail',
        'booking.guestPhone',
        'customer.id',
        'customer.fullName',
        'customer.email',
        'customer.phone',
        'showtime.id',
        'showtime.publicStartTime',
        'movie.id',
        'movie.title',
        'staff.id',
        'staff.fullName',
      ])
      .orderBy(
        'refund.createdAt',
        status === ERefundStatus.PENDING ? 'ASC' : 'DESC',
      )
      .addOrderBy('refund.id', 'DESC')
      .skip((page - 1) * pageSize)
      .take(pageSize);

    if (status) builder.andWhere('refund.status = :status', { status });
    if (reason) builder.andWhere('refund.reason = :reason', { reason });
    if (method) builder.andWhere('refund.method = :method', { method });
    if (search) {
      // Thoát ký tự đại diện để khách nhập % hay _ không làm sai kết quả
      const keyword = `%${search.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
      builder.andWhere(
        `(booking.bookingCode ILIKE :keyword OR customer.email ILIKE :keyword OR unaccent(customer.fullName) ILIKE unaccent(:keyword) OR booking.guestEmail ILIKE :keyword OR booking.guestPhone ILIKE :keyword OR unaccent(booking.guestName) ILIKE unaccent(:keyword))`,
        { keyword },
      );
    }

    const [refunds, totalItems] = await builder.getManyAndCount();
    return new ApiResponse(
      true,
      'Lấy danh sách hoàn tiền thành công',
      refunds,
      {
        page,
        pageSize,
        totalItems,
        totalPages: Math.ceil(totalItems / pageSize),
      },
    );
  }

  /**
   * Ghi nhận quản lý đã chuyển trả tiền cho khách.
   *
   * @param refundId Khoản đang chờ hoàn
   * @param adminId Người xử lý, lấy từ JWT
   * @param dto Mã giao dịch hoàn tiền và ghi chú
   * @throws CustomException (404) Khi không có khoản hoàn này
   * @throws CustomException (409) Khi khoản này đã được ghi nhận trước đó
   */
  async completeRefund(
    refundId: number,
    adminId: number,
    dto: CompleteRefundDto,
  ): Promise<ApiResponse<null>> {
    const refund = await this.dataSource.transaction(async (manager) => {
      // Bước 1: Khóa đơn trước để hai khoản hoàn của cùng một đơn không cập nhật chồng nhau
      const found = await manager.findOne(Refund, { where: { id: refundId } });
      if (!found) {
        throw new CustomException(
          HttpStatus.NOT_FOUND,
          'REFUND_NOT_FOUND',
          'Không tìm thấy khoản hoàn tiền',
        );
      }
      await manager.findOne(Booking, {
        where: { id: found.bookingId },
        lock: { mode: 'pessimistic_write' },
      });

      // Bước 2: Chỉ khoản còn chờ mới được ghi nhận, bấm hai lần không ghi đè mã cũ
      const result = await manager.update(
        Refund,
        { id: refundId, status: ERefundStatus.PENDING },
        {
          status: ERefundStatus.REFUNDED,
          refundCode: dto.refundCode,
          note: dto.note || null,
          processedById: adminId,
          refundedAt: new Date(),
        },
      );
      if (!result.affected) {
        throw new CustomException(
          HttpStatus.CONFLICT,
          'REFUND_ALREADY_COMPLETED',
          'Khoản này đã được ghi nhận hoàn tiền trước đó',
        );
      }

      // Bước 3: Đồng bộ trạng thái ở lần thanh toán và phần tổng hợp của đơn
      if (found.paymentTransactionId) {
        await manager.update(
          PaymentTransaction,
          { id: found.paymentTransactionId },
          { status: EPaymentStatus.REFUNDED },
        );
      }
      const remaining = await manager.count(Refund, {
        where: { bookingId: found.bookingId, status: ERefundStatus.PENDING },
      });
      if (remaining === 0) {
        await manager.update(
          Payment,
          {
            bookingId: found.bookingId,
            status: EPaymentStatus.REFUND_PENDING,
          },
          { status: EPaymentStatus.REFUNDED },
        );
      }
      return found;
    });

    this.logger.log(`Admin #${adminId} đã hoàn khoản #${refundId}`);
    void this.tellCustomer(refund, dto.refundCode);
    return new ApiResponse(true, 'Đã ghi nhận hoàn tiền', null);
  }

  /** Báo khách sau khi đã lưu; lỗi email không được làm hỏng việc ghi nhận. */
  private async tellCustomer(
    refund: Refund,
    refundCode: string,
  ): Promise<void> {
    try {
      const booking = await this.dataSource.getRepository(Booking).findOne({
        where: { id: refund.bookingId },
        relations: ['user'],
      });
      const contact = booking && getBookingContact(booking);
      if (!booking || !contact) {
        return;
      }
      const amount = refund.amount.toLocaleString('vi-VN');
      if (booking.userId) {
        this.eventEmitter.emit('notification.create', {
          userId: booking.userId,
          subject: 'Đã hoàn tiền',
          content: `Chúng tôi đã hoàn ${amount} đ cho đơn ${booking.bookingCode}. Mã giao dịch: ${refundCode}.`,
          type: ENotificationType.SYSTEM,
          link: '/booking-history',
        });
      }
      await this.mailService.sendNoticeEmail({
        toEmail: contact.email,
        customerName: contact.name,
        subject: `Đã hoàn tiền đơn ${booking.bookingCode}`,
        paragraphs: [
          'Chúng tôi đã chuyển trả tiền cho đơn của bạn. Tùy ngân hàng hoặc ví, tiền có thể cần thêm vài ngày để hiện trong tài khoản.',
        ],
        details: [
          ['Mã đơn', booking.bookingCode],
          ['Số tiền hoàn', `${amount} đ`],
          ['Mã giao dịch hoàn', refundCode],
        ],
      });
    } catch (error) {
      this.logger.error(
        `Không báo được cho khách về khoản hoàn #${refund.id}`,
        error instanceof Error ? error.stack : undefined,
      );
    }
  }
}
