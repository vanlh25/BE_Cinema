import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { InjectRepository } from '@nestjs/typeorm';
import { MoreThan, Repository } from 'typeorm';
import { ApiResponse } from '../../core/dto/ApiResponse.dto';
import { PaginationQueryDto } from '../../core/dto/pagination-query.dto';
import { CustomException } from '../../core/exceptions/custom.exception';
import { Booking } from '../booking/entities/booking.entity';
import { EBookingStatus } from '../booking/enums/booking.enum';
import { EDiscountType } from '../promotion/enums/promotion.enum';
import { User } from '../users/entities/user.entity';
import { EUserStatus } from '../users/enums/user.enum';
import { Notification } from './entities/notification.entity';
import { ENotificationType } from './enums/notification.enum';
import { NotificationGateway } from './notification.gateway';

export interface INotificationCreatePayload {
  userId: number;
  subject: string;
  content: string;
  type: ENotificationType;
  link?: string;
}

export interface IShowtimeEventPayload {
  showtimeId: number;
  movieTitle: string;
}

export interface IPromotionCreatedPayload {
  code: string;
  discountType: EDiscountType;
  discountValue: number;
}

const PROMOTION_USER_BATCH_SIZE = 500;
const NOTIFICATION_INSERT_CHUNK = 100;

@Injectable()
export class NotificationService {
  private readonly logger = new Logger(NotificationService.name);

  constructor(
    @InjectRepository(Notification)
    private readonly notificationRepository: Repository<Notification>,
    @InjectRepository(Booking)
    private readonly bookingRepository: Repository<Booking>,
    @InjectRepository(User)
    private readonly userRepository: Repository<User>,
    private readonly notificationGateway: NotificationGateway,
  ) {}

  /**
   * Lắng nghe sự kiện tạo thông báo đơn lẻ và đẩy realtime tới đúng user.
   */
  @OnEvent('notification.create')
  async handleNotificationCreateEvent(
    payload: INotificationCreatePayload,
  ): Promise<void> {
    try {
      const notification = this.notificationRepository.create({
        userId: payload.userId,
        subject: payload.subject,
        content: payload.content,
        type: payload.type,
        link: payload.link ?? null,
        isSent: true,
        sentAt: new Date(),
      });
      const savedNotification =
        await this.notificationRepository.save(notification);
      this.notificationGateway.emitNewNotification(
        payload.userId,
        savedNotification,
      );
    } catch (error) {
      this.logger.error(
        `Không thể tạo thông báo cho user #${payload.userId}`,
        error instanceof Error ? error.stack : undefined,
      );
    }
  }

  /**
   * Lắng nghe sự kiện suất chiếu bị hủy.
   */
  @OnEvent('showtime.cancelled')
  async handleShowtimeCancelled(payload: IShowtimeEventPayload): Promise<void> {
    const movieLabel = payload.movieTitle
      ? ` phim "${payload.movieTitle}"`
      : '';
    await this.notifyBookingsByShowtime(
      payload.showtimeId,
      'Suất chiếu bị hủy',
      (bookingCode) =>
        `Rất tiếc, suất chiếu${movieLabel} của đơn hàng ${bookingCode} đã bị hủy. Vui lòng liên hệ rạp để được hỗ trợ.`,
      '/booking-history',
    );
  }

  /**
   * Lắng nghe sự kiện suất chiếu bị đổi giờ.
   */
  @OnEvent('showtime.changed')
  async handleShowtimeChanged(payload: IShowtimeEventPayload): Promise<void> {
    await this.notifyBookingsByShowtime(
      payload.showtimeId,
      'Thay đổi thông tin suất chiếu',
      (bookingCode) =>
        `Suất chiếu phim "${payload.movieTitle}" của đơn hàng ${bookingCode} đã đổi giờ. Mở chi tiết đơn để xem giờ chiếu mới.`,
      '/booking-history',
    );
  }

  /**
   * Lắng nghe sự kiện tạo mã khuyến mãi mới và gửi thông báo theo lô cursor để tránh quá tải RAM.
   */
  @OnEvent('promotion.created')
  async handlePromotionCreated(
    promotion: IPromotionCreatedPayload,
  ): Promise<void> {
    try {
      const discountText =
        promotion.discountType === EDiscountType.PERCENTAGE
          ? `${promotion.discountValue}%`
          : `${promotion.discountValue.toLocaleString('vi-VN')} VNĐ`;

      let lastProcessedUserId = 0;

      // Duyệt người dùng theo từng lô 500 bản ghi bằng cursor ID thay vì tải toàn bảng users vào RAM
      while (true) {
        const usersBatch = await this.userRepository.find({
          where: {
            status: EUserStatus.ACTIVE,
            id: MoreThan(lastProcessedUserId),
          },
          select: ['id'],
          order: { id: 'ASC' },
          take: PROMOTION_USER_BATCH_SIZE,
        });

        if (usersBatch.length === 0) {
          break;
        }

        const now = new Date();
        const notifications = usersBatch.map((user) =>
          this.notificationRepository.create({
            userId: user.id,
            subject: 'Mã khuyến mãi mới',
            content: `Mã giảm giá mới dành cho bạn: Nhập ${promotion.code} để được giảm ${discountText}. Nhanh tay đặt vé ngay!`,
            type: ENotificationType.PROMOTION,
            link: '/promotions',
            isSent: true,
            sentAt: now,
          }),
        );

        const savedBatch = await this.notificationRepository.save(
          notifications,
          { chunk: NOTIFICATION_INSERT_CHUNK },
        );
        savedBatch.forEach((item) => {
          this.notificationGateway.emitNewNotification(item.userId, item);
        });

        lastProcessedUserId = usersBatch[usersBatch.length - 1].id;
        if (usersBatch.length < PROMOTION_USER_BATCH_SIZE) {
          break;
        }
      }
    } catch (error) {
      this.logger.error(
        `Lỗi phát thông báo khuyến mãi ${promotion.code}`,
        error instanceof Error ? error.stack : undefined,
      );
    }
  }

  /**
   * Lấy danh sách thông báo có phân trang của chính người dùng đang đăng nhập.
   */
  async getUserNotifications(
    userId: number,
    query: PaginationQueryDto,
  ): Promise<ApiResponse<Notification[]>> {
    const { page, pageSize } = query;
    const skip = (page - 1) * pageSize;

    const [notifications, totalItems] =
      await this.notificationRepository.findAndCount({
        where: { userId },
        order: { createdAt: 'DESC', id: 'DESC' },
        skip,
        take: pageSize,
      });

    const totalPages = Math.ceil(totalItems / pageSize);
    return new ApiResponse(
      true,
      'Lấy danh sách thông báo thành công',
      notifications,
      { page, pageSize, totalItems, totalPages },
    );
  }

  /**
   * Đánh dấu 1 thông báo thuộc sở hữu người dùng là đã đọc (chống IDOR theo userId).
   */
  async markAsRead(
    userId: number,
    notificationId: number,
  ): Promise<ApiResponse<null>> {
    const notification = await this.notificationRepository.findOne({
      where: { id: notificationId, userId },
    });

    if (!notification) {
      throw new CustomException(
        HttpStatus.NOT_FOUND,
        'NOTIFICATION_NOT_FOUND',
        'Không tìm thấy thông báo',
      );
    }

    notification.isRead = true;
    notification.readAt = new Date();
    await this.notificationRepository.save(notification);

    return new ApiResponse(true, 'Đã đánh dấu đọc', null);
  }

  async markAllAsRead(userId: number): Promise<ApiResponse<null>> {
    await this.notificationRepository.update(
      { userId, isRead: false },
      { isRead: true, readAt: new Date() },
    );

    return new ApiResponse(true, 'Đã đánh dấu đọc tất cả', null);
  }

  async getUnreadCount(
    userId: number,
  ): Promise<ApiResponse<{ count: number }>> {
    const count = await this.notificationRepository.count({
      where: { userId, isRead: false },
    });

    return new ApiResponse(true, 'Lấy số lượng chưa đọc thành công', { count });
  }

  private async notifyBookingsByShowtime(
    showtimeId: number,
    subject: string,
    buildContent: (bookingCode: string) => string,
    link: string | null,
  ): Promise<void> {
    try {
      const bookings = await this.bookingRepository.find({
        where: [
          { showtimeId, status: EBookingStatus.PAID },
          { showtimeId, status: EBookingStatus.PENDING },
        ],
        select: ['userId', 'bookingCode'],
      });

      const now = new Date();
      const notifications = bookings
        .filter((booking) => booking.userId !== null)
        .map((booking) =>
          this.notificationRepository.create({
            userId: booking.userId,
            subject,
            content: buildContent(booking.bookingCode),
            type: ENotificationType.SYSTEM,
            isSent: true,
            sentAt: now,
            link,
          }),
        );

      if (notifications.length === 0) {
        return;
      }

      const savedNotifications = await this.notificationRepository.save(
        notifications,
        { chunk: NOTIFICATION_INSERT_CHUNK },
      );
      savedNotifications.forEach((item) => {
        this.notificationGateway.emitNewNotification(item.userId, item);
      });
    } catch (error) {
      this.logger.error(
        `Lỗi gửi thông báo suất chiếu #${showtimeId}`,
        error instanceof Error ? error.stack : undefined,
      );
    }
  }
}
