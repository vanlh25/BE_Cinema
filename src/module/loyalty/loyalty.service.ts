import { HttpStatus, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ApiResponse } from '../../core/dto/ApiResponse.dto';
import { PaginationQueryDto } from '../../core/dto/pagination-query.dto';
import { CustomException } from '../../core/exceptions/custom.exception';
import { User } from '../users/entities/user.entity';
import { PointTransaction } from './entities/point-transaction.entity';
import { EMemberTier, EPointChange } from './enums/loyalty.enum';
import {
  findNextTier,
  ITierRule,
  loadMemberSpend,
  resolveTier,
  TIER_RULES,
} from './utils/member-tier';

export interface ILoyaltyInfoResponse {
  loyaltyPoints: number;
  pointValue: number;
  earnRate: number;
  maxDiscountRate: number;
  tier: EMemberTier;
  // Tổng tiền đã trả trong 12 tháng gần nhất, dùng để xét hạng
  yearlySpend: number;
  nextTier: ITierRule | null;
  tiers: readonly ITierRule[];
}

export interface IPointHistoryItem {
  id: number;
  type: EPointChange;
  amount: number;
  balanceAfter: number;
  bookingCode: string | null;
  createdAt: Date;
}

const LOYALTY_POINT_VALUE_VND = 1;
const LOYALTY_MAX_DISCOUNT_RATE = 0.2;

@Injectable()
export class LoyaltyService {
  constructor(
    @InjectRepository(User)
    private readonly userRepository: Repository<User>,
    @InjectRepository(PointTransaction)
    private readonly pointRepository: Repository<PointTransaction>,
  ) {}

  /** Điểm, hạng hiện tại và số tiền còn thiếu để lên hạng của chính người đang đăng nhập. */
  async getInfo(userId: number): Promise<ApiResponse<ILoyaltyInfoResponse>> {
    const [user, yearlySpend] = await Promise.all([
      this.userRepository.findOne({
        where: { id: userId },
        select: ['id', 'loyaltyPoints'],
      }),
      loadMemberSpend(this.userRepository.manager, userId),
    ]);
    if (!user) {
      throw new CustomException(
        HttpStatus.NOT_FOUND,
        'USER_NOT_FOUND',
        'Không tìm thấy người dùng',
      );
    }
    const { tier, earnRate } = resolveTier(yearlySpend);
    return new ApiResponse(true, 'Lấy thông tin điểm tích lũy thành công', {
      loyaltyPoints: user.loyaltyPoints,
      pointValue: LOYALTY_POINT_VALUE_VND,
      earnRate,
      maxDiscountRate: LOYALTY_MAX_DISCOUNT_RATE,
      tier,
      yearlySpend,
      nextTier: findNextTier(yearlySpend),
      tiers: TIER_RULES,
    });
  }

  /** Lịch sử cộng trừ điểm, mới nhất đứng trước. */
  async getPointHistory(
    userId: number,
    { page, pageSize }: PaginationQueryDto,
  ): Promise<ApiResponse<IPointHistoryItem[]>> {
    const [rows, totalItems] = await this.pointRepository.findAndCount({
      where: { userId },
      relations: { booking: true },
      select: { booking: { id: true, bookingCode: true } },
      order: { id: 'DESC' },
      skip: (page - 1) * pageSize,
      take: pageSize,
    });
    return new ApiResponse(
      true,
      'Lấy lịch sử điểm thành công',
      rows.map((row) => ({
        id: row.id,
        type: row.type,
        amount: row.amount,
        balanceAfter: row.balanceAfter,
        bookingCode: row.booking?.bookingCode ?? null,
        createdAt: row.createdAt,
      })),
      {
        page,
        pageSize,
        totalItems,
        totalPages: Math.ceil(totalItems / pageSize),
      },
    );
  }
}
