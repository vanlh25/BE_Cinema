import { Booking } from '../booking/entities/booking.entity';
import { EBookingStatus } from '../booking/enums/booking.enum';
import { HttpStatus, Injectable } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { InjectRepository } from '@nestjs/typeorm';
import { In, IsNull, MoreThanOrEqual, Repository } from 'typeorm';
import { ApiResponse } from '../../core/dto/ApiResponse.dto';
import { PaginationQueryDto } from '../../core/dto/pagination-query.dto';
import { CustomException } from '../../core/exceptions/custom.exception';
import { HOME_CACHE_KEY } from '../home/home.service';
import { Movie } from '../movie/entities/movie.entity';
import { RedisService } from '../redis/redis.service';
import { Cinema } from '../cinema/entities/cinema.entity';
import { Showtime } from '../showtime/entities/showtime.entity';
import { vietnamToday } from '../showtime/utils/vietnam-day';
import {
  CheckPromotionDto,
  CreatePromotionDto,
  PromotionConditionsDto,
  UpdatePromotionDto,
} from './dto/promotion.dto';
import { Promotion } from './entities/promotion.entity';
import { EDiscountType } from './enums/promotion.enum';
import {
  assertPromotionFitsShowtime,
  assertPromotionMinOrder,
  isPromotionOwnedBy,
} from './utils/promotion-rules';

type PromotionConditions = Pick<
  Promotion,
  'minOrderAmount' | 'maxDiscountAmount' | 'weekdays' | 'cinemaIds'
>;

export interface ICheckedPromotionResponse extends PromotionConditions {
  id: number;
  code: string;
  discountType: EDiscountType;
  discountValue: number;
  description: string;
  movieId: number | null;
}

export interface IPublicPromotionMovie {
  id: number;
  title: string;
  posterUrl: string | null;
}

export interface IPublicPromotionResponse extends PromotionConditions {
  // Tên các rạp áp dụng, rỗng khi dùng được ở mọi rạp
  cinemaNames: string[];
  id: number;
  code: string;
  description: string | null;
  discountType: EDiscountType;
  discountValue: number;
  startDate: Date;
  endDate: Date;
  movieId: number | null;
  movie: IPublicPromotionMovie | null;
  remainingUsage: number | null;
}

export type IPersonalPromotionResponse = Pick<
  Promotion,
  | 'id'
  | 'code'
  | 'discountType'
  | 'discountValue'
  | 'maxDiscountAmount'
  | 'startDate'
  | 'endDate'
> & { description: string | null };

const MAX_PERSONAL_PROMOTIONS = 20;
const VIETNAM_OFFSET = '+07:00';
const VIETNAM_TIMEZONE = 'Asia/Ho_Chi_Minh';
const MAX_PERCENTAGE_DISCOUNT = 100;

@Injectable()
export class PromotionService {
  constructor(
    @InjectRepository(Promotion)
    private readonly promotionRepository: Repository<Promotion>,
    @InjectRepository(Movie)
    private readonly movieRepository: Repository<Movie>,
    @InjectRepository(Booking)
    private readonly bookingRepository: Repository<Booking>,
    private readonly redisService: RedisService,
    private readonly eventEmitter: EventEmitter2,
  ) {}

  async create(dto: CreatePromotionDto): Promise<ApiResponse<Promotion>> {
    const normalizedCode = dto.code.trim().toUpperCase();
    this.validateDiscountRules(dto.discountType, dto.discountValue);
    this.validateDateRange(dto.startDate, dto.endDate);

    const existing = await this.promotionRepository.findOne({
      where: { code: normalizedCode },
    });
    if (existing) {
      throw new CustomException(
        HttpStatus.CONFLICT,
        'PROMOTION_CODE_EXISTS',
        'Mã khuyến mãi đã tồn tại',
      );
    }

    if (dto.movieId) {
      await this.assertMovieExists(dto.movieId);
    }

    const conditions = await this.resolveConditions(dto.discountType, dto);

    const promotion = this.promotionRepository.create({
      ...dto,
      ...conditions,
      code: normalizedCode,
      isActive: dto.isActive ?? true,
      usedCount: 0,
    });
    const saved = await this.promotionRepository.save(promotion);
    await this.invalidateHomeCache();

    if (saved.isActive) {
      this.eventEmitter.emit('promotion.created', {
        code: saved.code,
        discountType: saved.discountType,
        discountValue: saved.discountValue,
      });
    }

    return new ApiResponse(true, 'Tạo khuyến mãi thành công', saved);
  }

  async findAll(query: PaginationQueryDto): Promise<ApiResponse<Promotion[]>> {
    const { page, pageSize } = query;
    const skip = (page - 1) * pageSize;

    const [promotions, totalItems] =
      await this.promotionRepository.findAndCount({
        skip,
        take: pageSize,
        order: { id: 'DESC' },
        relations: ['movie'],
        // Mã sinh nhật do hệ thống tặng từng khách, không trộn vào danh sách quản lý
        where: { ownerUserId: IsNull() },
      });
    const totalPages = Math.ceil(totalItems / pageSize);

    return new ApiResponse(
      true,
      'Lấy danh sách khuyến mãi thành công',
      promotions,
      { page, pageSize, totalItems, totalPages },
    );
  }

  /**
   * Trả danh sách ưu đãi công khai đang hiệu lực theo ngày giờ Việt Nam,
   * còn lượt sử dụng và chỉ lọc các trường an toàn cho khách hàng.
   */
  async findPublicActive(
    query: PaginationQueryDto,
  ): Promise<ApiResponse<IPublicPromotionResponse[]>> {
    const { page, pageSize } = query;
    const skip = (page - 1) * pageSize;
    const todayVN = new Intl.DateTimeFormat('en-CA', {
      timeZone: VIETNAM_TIMEZONE,
    }).format(new Date());

    const [promotions, totalItems] = await this.promotionRepository
      .createQueryBuilder('promotion')
      .leftJoinAndSelect('promotion.movie', 'movie')
      .where('promotion.isActive = true')
      .andWhere('promotion.ownerUserId IS NULL')
      .andWhere('promotion.startDate <= :todayVN', { todayVN })
      .andWhere('promotion.endDate >= :todayVN', { todayVN })
      .andWhere(
        '(promotion.maxUsage IS NULL OR promotion.usedCount < promotion.maxUsage)',
      )
      .orderBy('promotion.endDate', 'ASC')
      .addOrderBy('promotion.id', 'DESC')
      .skip(skip)
      .take(pageSize)
      .getManyAndCount();

    const totalPages = Math.ceil(totalItems / pageSize);
    const cinemaNameById = await this.loadCinemaNames(promotions);
    const publicItems: IPublicPromotionResponse[] = promotions.map((item) => ({
      ...this.pickConditions(item),
      cinemaNames: (item.cinemaIds ?? []).flatMap(
        (cinemaId) => cinemaNameById.get(cinemaId) ?? [],
      ),
      id: item.id,
      code: item.code,
      description: item.description ?? null,
      discountType: item.discountType,
      discountValue: item.discountValue,
      startDate: item.startDate,
      endDate: item.endDate,
      movieId: item.movieId ?? null,
      movie: item.movie
        ? {
            id: item.movie.id,
            title: item.movie.title,
            posterUrl: item.movie.posterUrl ?? null,
          }
        : null,
      remainingUsage:
        item.maxUsage !== null && item.maxUsage !== undefined
          ? Math.max(0, item.maxUsage - item.usedCount)
          : null,
    }));

    return new ApiResponse(
      true,
      'Lấy danh sách ưu đãi đang áp dụng thành công',
      publicItems,
      { page, pageSize, totalItems, totalPages },
    );
  }

  /** Mã tặng riêng còn dùng được của khách đang đăng nhập. */
  async findMine(
    userId: number,
  ): Promise<ApiResponse<IPersonalPromotionResponse[]>> {
    const promotions = await this.promotionRepository.find({
      where: {
        ownerUserId: userId,
        isActive: true,
        endDate: MoreThanOrEqual(new Date(`${vietnamToday()}T00:00:00Z`)),
      },
      order: { endDate: 'ASC' },
      take: MAX_PERSONAL_PROMOTIONS,
    });
    return new ApiResponse(
      true,
      'Lấy ưu đãi của bạn thành công',
      promotions
        .filter((item) => !item.maxUsage || item.usedCount < item.maxUsage)
        .map((item) => ({
          id: item.id,
          code: item.code,
          description: item.description ?? null,
          discountType: item.discountType,
          discountValue: item.discountValue,
          maxDiscountAmount: item.maxDiscountAmount,
          startDate: item.startDate,
          endDate: item.endDate,
        })),
    );
  }

  async findOne(id: number): Promise<ApiResponse<Promotion>> {
    const promotion = await this.promotionRepository.findOne({
      where: { id },
      relations: ['movie'],
    });
    if (!promotion) {
      throw new CustomException(
        HttpStatus.NOT_FOUND,
        'PROMOTION_NOT_FOUND',
        'Không tìm thấy khuyến mãi',
      );
    }
    return new ApiResponse(
      true,
      'Lấy thông tin khuyến mãi thành công',
      promotion,
    );
  }

  async update(
    id: number,
    dto: UpdatePromotionDto,
  ): Promise<ApiResponse<Promotion>> {
    const promotion = await this.promotionRepository.findOne({ where: { id } });
    if (!promotion) {
      throw new CustomException(
        HttpStatus.NOT_FOUND,
        'PROMOTION_NOT_FOUND',
        'Không tìm thấy khuyến mãi',
      );
    }

    const nextCode = dto.code ? dto.code.trim().toUpperCase() : promotion.code;
    if (nextCode !== promotion.code) {
      const conflict = await this.promotionRepository.findOne({
        where: { code: nextCode },
      });
      if (conflict && conflict.id !== id) {
        throw new CustomException(
          HttpStatus.CONFLICT,
          'PROMOTION_CODE_EXISTS',
          'Mã khuyến mãi đã tồn tại',
        );
      }
    }

    const nextType = dto.discountType ?? promotion.discountType;
    const nextValue = dto.discountValue ?? promotion.discountValue;
    this.validateDiscountRules(nextType, nextValue);

    const nextStart = dto.startDate ?? promotion.startDate;
    const nextEnd = dto.endDate ?? promotion.endDate;
    this.validateDateRange(nextStart, nextEnd);

    if (dto.movieId) {
      await this.assertMovieExists(dto.movieId);
    }

    promotion.code = nextCode;
    promotion.discountType = nextType;
    promotion.discountValue = nextValue;
    if (dto.description !== undefined) promotion.description = dto.description;
    if (dto.movieId !== undefined) {
      promotion.movieId = dto.movieId ?? (null as unknown as number);
    }
    if (dto.startDate !== undefined) {
      promotion.startDate = new Date(dto.startDate);
    }
    if (dto.endDate !== undefined) {
      promotion.endDate = new Date(dto.endDate);
    }
    if (dto.maxUsage !== undefined) {
      promotion.maxUsage = dto.maxUsage ?? (null as unknown as number);
    }
    if (dto.isActive !== undefined) promotion.isActive = dto.isActive;
    // Điều kiện không gửi lên thì giữ nguyên, gửi null hoặc mảng rỗng thì gỡ bỏ
    Object.assign(
      promotion,
      await this.resolveConditions(nextType, {
        ...this.pickConditions(promotion),
        ...Object.fromEntries(
          Object.entries(dto).filter(([, value]) => value !== undefined),
        ),
      }),
    );

    const updated = await this.promotionRepository.save(promotion);
    await this.invalidateHomeCache();
    return new ApiResponse(true, 'Cập nhật khuyến mãi thành công', updated);
  }

  async remove(id: number): Promise<ApiResponse<null>> {
    const promotion = await this.promotionRepository.findOne({ where: { id } });
    if (!promotion) {
      throw new CustomException(
        HttpStatus.NOT_FOUND,
        'PROMOTION_NOT_FOUND',
        'Không tìm thấy khuyến mãi',
      );
    }

    const usedInBookings = await this.bookingRepository.count({
      where: { promotionId: id },
    });
    if (usedInBookings > 0) {
      // Vô hiệu hóa mềm khi mã đã từng gắn với đơn đặt vé để không vỡ khóa ngoại PostgreSQL
      promotion.isActive = false;
      await this.promotionRepository.save(promotion);
      await this.invalidateHomeCache();
      return new ApiResponse(
        true,
        'Mã khuyến mãi đã được sử dụng trong đơn hàng nên đã chuyển sang ngừng hoạt động',
        null,
      );
    }

    await this.promotionRepository.remove(promotion);
    await this.invalidateHomeCache();
    return new ApiResponse(true, 'Xóa khuyến mãi thành công', null);
  }

  /**
   * Kiểm tra tính hợp lệ của mã khuyến mãi: còn hoạt động, trong khung ngày Việt Nam
   * (tới hết 23:59:59.999 ngày endDate), còn lượt dùng và khớp phim (nếu ràng buộc phim).
   */
  async checkPromotion(
    dto: CheckPromotionDto,
    userId?: number,
  ): Promise<ApiResponse<ICheckedPromotionResponse>> {
    const normalizedCode = dto.code.trim().toUpperCase();
    const promotion = await this.promotionRepository.findOne({
      where: { code: normalizedCode },
      relations: ['movie'],
    });

    // SECURITY: mã riêng của khách khác được báo như mã không có thật
    if (!promotion || !isPromotionOwnedBy(promotion, userId)) {
      throw new CustomException(
        HttpStatus.BAD_REQUEST,
        'PROMOTION_NOT_FOUND',
        'Mã khuyến mãi không tồn tại',
      );
    }

    if (!promotion.isActive) {
      throw new CustomException(
        HttpStatus.BAD_REQUEST,
        'PROMOTION_INACTIVE',
        'Mã khuyến mãi không còn hoạt động',
      );
    }

    // So sánh ngày hiệu lực theo giờ Việt Nam để không hết hạn sớm mất ngày cuối cùng
    const now = new Date();
    const startBound = this.parseDateStartVN(promotion.startDate);
    const endBound = this.parseDateEndVN(promotion.endDate);
    if (now < startBound || now > endBound) {
      throw new CustomException(
        HttpStatus.BAD_REQUEST,
        'PROMOTION_EXPIRED',
        'Mã khuyến mãi đã hết hạn hoặc chưa đến thời gian áp dụng',
      );
    }

    if (promotion.maxUsage && promotion.usedCount >= promotion.maxUsage) {
      throw new CustomException(
        HttpStatus.BAD_REQUEST,
        'PROMOTION_MAX_USAGE',
        'Mã khuyến mãi đã hết lượt sử dụng',
      );
    }

    // Chặn bypass: nếu mã chỉ áp dụng cho 1 phim cụ thể thì bắt buộc phải khớp movieId
    if (promotion.movieId && promotion.movieId !== dto.movieId) {
      throw new CustomException(
        HttpStatus.BAD_REQUEST,
        'PROMOTION_MOVIE_MISMATCH',
        'Mã khuyến mãi này không áp dụng cho phim bạn đang chọn',
      );
    }

    if (dto.showtimeId) {
      const showtime = await this.promotionRepository.manager.findOne(
        Showtime,
        { where: { id: dto.showtimeId }, relations: ['room'] },
      );
      if (!showtime?.room) {
        throw new CustomException(
          HttpStatus.NOT_FOUND,
          'SHOWTIME_NOT_FOUND',
          'Không tìm thấy suất chiếu',
        );
      }
      assertPromotionFitsShowtime(promotion, {
        startTime: new Date(showtime.publicStartTime),
        cinemaId: showtime.room.cinemaId,
      });
    }
    if (dto.orderAmount !== undefined) {
      assertPromotionMinOrder(promotion, dto.orderAmount);
    }

    // Mỗi tài khoản chỉ dùng một mã một lần; báo ngay khi kiểm tra thay vì đợi tạo đơn
    if (
      userId &&
      (await this.promotionRepository.manager.count(Booking, {
        where: {
          userId,
          promotionId: promotion.id,
          status: In([EBookingStatus.PENDING, EBookingStatus.PAID]),
        },
      })) > 0
    ) {
      throw new CustomException(
        HttpStatus.BAD_REQUEST,
        'PROMOTION_ALREADY_USED',
        'Bạn đã sử dụng mã khuyến mãi này',
      );
    }

    return new ApiResponse(true, 'Mã khuyến mãi hợp lệ', {
      id: promotion.id,
      code: promotion.code,
      discountType: promotion.discountType,
      discountValue: promotion.discountValue,
      description: promotion.description,
      movieId: promotion.movieId ?? null,
      ...this.pickConditions(promotion),
    });
  }

  /**
   * Chuẩn hóa điều kiện trước khi lưu: danh sách rỗng coi như không giới hạn,
   * và mã giảm số tiền cố định không có mức giảm tối đa.
   *
   * @throws CustomException (400) Khi có rạp không tồn tại
   */
  private async resolveConditions(
    discountType: EDiscountType,
    dto: PromotionConditionsDto,
  ): Promise<PromotionConditions> {
    const cinemaIds = dto.cinemaIds?.length ? dto.cinemaIds : null;
    if (cinemaIds) {
      const found = await this.promotionRepository.manager.count(Cinema, {
        where: { id: In(cinemaIds) },
      });
      if (found !== cinemaIds.length) {
        throw new CustomException(
          HttpStatus.BAD_REQUEST,
          'CINEMA_NOT_FOUND',
          'Có rạp áp dụng không tồn tại',
        );
      }
    }
    return {
      minOrderAmount: dto.minOrderAmount ?? null,
      maxDiscountAmount:
        discountType === EDiscountType.PERCENTAGE
          ? (dto.maxDiscountAmount ?? null)
          : null,
      weekdays: dto.weekdays?.length
        ? [...dto.weekdays].sort((a, b) => a - b)
        : null,
      cinemaIds,
    };
  }

  private pickConditions(promotion: Promotion): PromotionConditions {
    return {
      minOrderAmount: promotion.minOrderAmount ?? null,
      maxDiscountAmount: promotion.maxDiscountAmount ?? null,
      weekdays: promotion.weekdays ?? null,
      cinemaIds: promotion.cinemaIds ?? null,
    };
  }

  private async loadCinemaNames(
    promotions: Promotion[],
  ): Promise<Map<number, string>> {
    const cinemaIds = [
      ...new Set(promotions.flatMap((item) => item.cinemaIds ?? [])),
    ];
    if (cinemaIds.length === 0) {
      return new Map();
    }
    const cinemas = await this.promotionRepository.manager.find(Cinema, {
      where: { id: In(cinemaIds) },
      select: ['id', 'name'],
    });
    return new Map(cinemas.map((cinema) => [cinema.id, cinema.name]));
  }

  private validateDiscountRules(type: EDiscountType, value: number): void {
    if (type === EDiscountType.PERCENTAGE && value > MAX_PERCENTAGE_DISCOUNT) {
      throw new CustomException(
        HttpStatus.BAD_REQUEST,
        'INVALID_DISCOUNT_VALUE',
        'Phần trăm giảm giá không được vượt quá 100%',
      );
    }
  }

  private validateDateRange(
    startDate: Date | string,
    endDate: Date | string,
  ): void {
    const startBound = this.parseDateStartVN(startDate);
    const endBound = this.parseDateEndVN(endDate);
    if (endBound < startBound) {
      throw new CustomException(
        HttpStatus.BAD_REQUEST,
        'INVALID_DATE_RANGE',
        'Ngày kết thúc phải lớn hơn hoặc bằng ngày bắt đầu',
      );
    }
  }

  private async assertMovieExists(movieId: number): Promise<void> {
    const movie = await this.movieRepository.findOne({
      where: { id: movieId },
      select: ['id'],
    });
    if (!movie) {
      throw new CustomException(
        HttpStatus.NOT_FOUND,
        'MOVIE_NOT_FOUND',
        'Không tìm thấy bộ phim được gán cho khuyến mãi',
      );
    }
  }

  private parseDateStartVN(dateValue: Date | string): Date {
    const dateStr = this.extractDateOnlyString(dateValue);
    return new Date(`${dateStr}T00:00:00.000${VIETNAM_OFFSET}`);
  }

  private parseDateEndVN(dateValue: Date | string): Date {
    const dateStr = this.extractDateOnlyString(dateValue);
    return new Date(`${dateStr}T23:59:59.999${VIETNAM_OFFSET}`);
  }

  private extractDateOnlyString(dateValue: Date | string): string {
    if (typeof dateValue === 'string') {
      return dateValue.slice(0, 10);
    }
    return dateValue.toISOString().slice(0, 10);
  }

  private async invalidateHomeCache(): Promise<void> {
    try {
      await this.redisService.del(HOME_CACHE_KEY);
    } catch {
      // Bỏ qua nếu Redis tạm gián đoạn
    }
  }
}
