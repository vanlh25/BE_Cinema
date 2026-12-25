import { Injectable, Logger } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Cron, CronExpression } from '@nestjs/schedule';
import { InjectRepository } from '@nestjs/typeorm';
import { randomBytes } from 'crypto';
import { Repository } from 'typeorm';
import { ENotificationType } from '../notification/enums/notification.enum';
import { Promotion } from '../promotion/entities/promotion.entity';
import { EDiscountType } from '../promotion/enums/promotion.enum';
import { vietnamToday } from '../showtime/utils/vietnam-day';
import { User } from '../users/entities/user.entity';
import { EUserRole, EUserStatus } from '../users/enums/user.enum';

const BIRTHDAY_DISCOUNT_PERCENT = 20;
const BIRTHDAY_MAX_DISCOUNT_VND = 50_000;
const GIFT_BATCH_SIZE = 200;

/** Tặng mã giảm giá riêng cho khách trong tháng sinh, mỗi năm một lần. */
@Injectable()
export class BirthdayGiftService {
  private readonly logger = new Logger(BirthdayGiftService.name);

  constructor(
    @InjectRepository(User)
    private readonly userRepository: Repository<User>,
    @InjectRepository(Promotion)
    private readonly promotionRepository: Repository<Promotion>,
    private readonly eventEmitter: EventEmitter2,
  ) {}

  /**
   * Chạy mỗi giờ để khách vừa khai ngày sinh trong tháng cũng nhận được mã.
   * Chạy trùng trên nhiều máy chủ không tặng hai lần nhờ chỉ mục duy nhất theo khách và năm.
   */
  @Cron(CronExpression.EVERY_HOUR)
  async sendGifts(): Promise<void> {
    const today = vietnamToday();
    const [year, month] = today.split('-').map(Number);
    // Ngày 0 của tháng sau là ngày cuối của tháng này
    const lastDay = new Date(Date.UTC(year, month, 0));

    const users = await this.userRepository
      .createQueryBuilder('user')
      .select(['user.id'])
      .where('user.role = :role', { role: EUserRole.CUSTOMER })
      .andWhere('user.status = :status', { status: EUserStatus.ACTIVE })
      .andWhere('EXTRACT(MONTH FROM user.dateOfBirth) = :month', { month })
      .andWhere(
        `NOT EXISTS (SELECT 1 FROM "promotions" p WHERE p."ownerUserId" = user.id AND p."birthdayYear" = :year)`,
        { year },
      )
      .orderBy('user.id', 'ASC')
      .take(GIFT_BATCH_SIZE)
      .getMany();

    for (const { id } of users) {
      try {
        await this.giveCode(id, year, new Date(`${today}T00:00:00Z`), lastDay);
      } catch (error) {
        this.logger.error(
          `Không tặng được mã sinh nhật cho user #${id}`,
          error instanceof Error ? error.stack : undefined,
        );
      }
    }
  }

  private async giveCode(
    userId: number,
    year: number,
    startDate: Date,
    endDate: Date,
  ): Promise<void> {
    const code = `SN${year}${randomBytes(4).toString('hex').toUpperCase()}`;
    const result = await this.promotionRepository
      .createQueryBuilder()
      .insert()
      .values({
        code,
        description: 'Quà sinh nhật dành riêng cho bạn',
        discountType: EDiscountType.PERCENTAGE,
        discountValue: BIRTHDAY_DISCOUNT_PERCENT,
        maxDiscountAmount: BIRTHDAY_MAX_DISCOUNT_VND,
        maxUsage: 1,
        startDate,
        endDate,
        isActive: true,
        ownerUserId: userId,
        birthdayYear: year,
      })
      .orIgnore()
      .returning(['id'])
      .execute();
    // Máy chủ khác vừa tặng xong thì không báo thêm lần nữa
    if ((result.raw as unknown[]).length === 0) {
      return;
    }
    this.eventEmitter.emit('notification.create', {
      userId,
      subject: 'Chúc mừng sinh nhật bạn',
      content: `CinePulse tặng bạn mã ${code}, giảm ${BIRTHDAY_DISCOUNT_PERCENT}% tối đa ${BIRTHDAY_MAX_DISCOUNT_VND.toLocaleString('vi-VN')}đ, dùng một lần đến hết ngày ${endDate.toISOString().slice(0, 10).split('-').reverse().join('/')}.`,
      type: ENotificationType.PROMOTION,
      link: '/promotions',
    });
  }
}
