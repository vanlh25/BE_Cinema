import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, MoreThanOrEqual, LessThanOrEqual } from 'typeorm';
import { Booking } from '../booking/entities/booking.entity';
import {
  findNextTier,
  loadMemberSpend,
  resolveTier,
} from '../loyalty/utils/member-tier';
import { EDiscountType } from '../promotion/enums/promotion.enum';
import { Promotion } from '../promotion/entities/promotion.entity';
import { vietnamToday } from '../showtime/utils/vietnam-day';
import { ETicketStatus } from '../ticket/enums/ticket.enum';
import { User } from '../users/entities/user.entity';
import { USER_RECENT_BOOKINGS_LIMIT } from './ai-advisor.constants';

export interface IAdvisorUserBooking {
  bookingCode: string;
  status: string;
  movieTitle: string;
  cinemaName: string;
  roomName: string;
  showtimeStart: string;
  seatLabels: string | null;
  totalAmount: number;
  concessions: string[];
  concessionsDelivered: boolean;
  ticketSummary: {
    total: number;
    active: number;
    used: number;
  };
}

export interface IAdvisorUserPromo {
  code: string;
  description: string | null;
  discountType: EDiscountType;
  discountValue: number;
  maxDiscountAmount: number | null;
  endDate: string;
}

export interface IAdvisorUserContext {
  fullName: string;
  loyaltyPoints: number;
  tier: string;
  earnRatePercent: number;
  yearlySpend: number;
  nextTier: { tier: string; remainingSpend: number } | null;
  personalPromotions: IAdvisorUserPromo[];
  recentBookings: IAdvisorUserBooking[];
}

/**
 * Nạp thông tin cá nhân của đúng người đang đăng nhập (hạng, điểm, mã sinh nhật riêng, đơn gần đây).
 * Tuyệt đối KHÔNG lưu vào Redis cache dùng chung giữa các người dùng.
 */
@Injectable()
export class AdvisorUserContextService {
  private readonly logger = new Logger(AdvisorUserContextService.name);

  constructor(
    @InjectDataSource()
    private readonly dataSource: DataSource,
  ) {}

  async loadForUser(userId: number): Promise<IAdvisorUserContext | null> {
    try {
      const todayDate = new Date(`${vietnamToday()}T00:00:00.000Z`);
      const [user, yearlySpend, bookings, personalPromos] = await Promise.all([
        this.dataSource.getRepository(User).findOne({
          where: { id: userId },
          select: ['id', 'fullName', 'loyaltyPoints'],
        }),
        loadMemberSpend(this.dataSource.manager, userId),
        this.dataSource.getRepository(Booking).find({
          where: { userId },
          relations: {
            showtime: { movie: true, room: { cinema: true } },
            bookingConcessions: { product: true },
            tickets: true,
          },
          order: { createdAt: 'DESC', id: 'DESC' },
          take: USER_RECENT_BOOKINGS_LIMIT,
        }),
        this.dataSource.getRepository(Promotion).find({
          where: {
            ownerUserId: userId,
            isActive: true,
            startDate: LessThanOrEqual(todayDate),
            endDate: MoreThanOrEqual(todayDate),
          },
          order: { endDate: 'ASC' },
        }),
      ]);

      if (!user) {
        return null;
      }

      const tierRule = resolveTier(yearlySpend);
      const nextRule = findNextTier(yearlySpend);

      return {
        fullName: user.fullName,
        loyaltyPoints: user.loyaltyPoints ?? 0,
        tier: tierRule.tier,
        earnRatePercent: Math.round(tierRule.earnRate * 100),
        yearlySpend,
        nextTier: nextRule
          ? {
              tier: nextRule.tier,
              remainingSpend: Math.max(nextRule.minSpend - yearlySpend, 0),
            }
          : null,
        personalPromotions: personalPromos
          .filter(
            (promo) =>
              promo.maxUsage === null || promo.usedCount < promo.maxUsage,
          )
          .map((promo) => ({
            code: promo.code,
            description: promo.description ?? null,
            discountType: promo.discountType,
            discountValue: promo.discountValue,
            maxDiscountAmount: promo.maxDiscountAmount,
            endDate: String(promo.endDate).slice(0, 10),
          })),
        recentBookings: bookings.map((booking) => {
          const tickets = booking.tickets ?? [];
          const activeCount = tickets.filter(
            (t) => t.status === ETicketStatus.ACTIVE && !t.isCheckedIn,
          ).length;
          const usedCount = tickets.filter(
            (t) => t.status === ETicketStatus.USED || t.isCheckedIn,
          ).length;
          return {
            bookingCode: booking.bookingCode,
            status: booking.status,
            movieTitle: booking.showtime?.movie?.title ?? 'Phim',
            cinemaName: booking.showtime?.room?.cinema?.name ?? 'Rạp',
            roomName: booking.showtime?.room?.name ?? 'Phòng',
            showtimeStart: booking.showtime?.publicStartTime
              ? booking.showtime.publicStartTime.toISOString()
              : '',
            seatLabels: booking.seatLabels,
            totalAmount: booking.totalAmount,
            concessions: (booking.bookingConcessions ?? []).map(
              (item) => `${item.product?.name ?? 'Bắp nước'} x${item.quantity}`,
            ),
            concessionsDelivered: Boolean(booking.concessionsDeliveredAt),
            ticketSummary: {
              total: tickets.length,
              active: activeCount,
              used: usedCount,
            },
          };
        }),
      };
    } catch (error) {
      this.logger.warn(
        `Không nạp được ngữ cảnh cá nhân cho user #${userId}: ${error instanceof Error ? error.message : String(error)}`,
      );
      return null;
    }
  }
}
