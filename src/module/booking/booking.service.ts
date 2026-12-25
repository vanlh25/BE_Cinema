import { randomUUID } from 'crypto';
import { HttpStatus, Injectable, Logger, Optional } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { randomBytes } from 'crypto';
import {
  DataSource,
  EntityManager,
  FindOptionsWhere,
  In,
  IsNull,
  MoreThan,
  MoreThanOrEqual,
  Repository,
} from 'typeorm';
import { ApiResponse } from '../../core/dto/ApiResponse.dto';
import { PaginationQueryDto } from '../../core/dto/pagination-query.dto';
import { CustomException } from '../../core/exceptions/custom.exception';
import { IAuthenticatedUser } from '../../core/security/jwt/jwt-payload.interface';
import {
  assertCinemaScope,
  canOperateCinema,
  getStaffCinemaId,
} from '../../core/security/roles/staff-scope';
import { Room } from '../cinema/entities/room.entity';
import { Seat } from '../cinema/entities/seat.entity';
import {
  ESeatStatus,
  ECinemaStatus,
  ESeatType,
  ERoomStatus,
} from '../cinema/enums/cinema.enum';
import { ConcessionProduct } from '../concession/entities/concession-product.entity';
import { ConcessionStock } from '../concession/entities/concession-stock.entity';
import { returnStock, takeStock } from '../concession/utils/concession-stock';
import { EAgeRating, EMovieStatus } from '../movie/enums/movie.enum';
import { ENotificationType } from '../notification/enums/notification.enum';
import { Refund } from '../payment/entities/refund.entity';
import { ScheduleChange } from '../payment/entities/schedule-change.entity';
import { restoreBookingResources } from '../payment/utils/restore-booking-resources';
import { PricingService } from '../pricing/pricing.service';
import { EAudienceType } from '../pricing/enums/pricing.enum';
import {
  calculateSeatPrice,
  canSellChildTicket,
  findBasePrice,
} from '../pricing/utils/seat-price';
import { resolveSeatType } from '../cinema/utils/seat-layout';
import { Promotion } from '../promotion/entities/promotion.entity';
import {
  assertPromotionFitsShowtime,
  assertPromotionMinOrder,
  calculatePromotionDiscount,
} from '../promotion/utils/promotion-rules';
import { RedisService } from '../redis/redis.service';
import { Showtime } from '../showtime/entities/showtime.entity';
import { EShowtimeStatus } from '../showtime/enums/EShowTimeStatus.enum';
import { TicketPrice } from '../ticket/entities/ticket-price.entity';
import { Ticket } from '../ticket/entities/ticket.entity';
import { ETicketStatus } from '../ticket/enums/ticket.enum';
import { User } from '../users/entities/user.entity';
import { EUserRole, EUserStatus } from '../users/enums/user.enum';
import {
  ConcessionItemDto,
  CreateBookingDto,
  GetBookingsQueryDto,
  HoldSeatsDto,
  ReleaseSeatsDto,
  SeatAudienceDto,
  MAX_SEATS_PER_BOOKING,
} from './dto/booking.dto';
import { UpdateBookingConcessionsDto } from './dto/update-concessions.dto';
import { BookingConcession } from './entities/booking-concession.entity';
import { Booking } from './entities/booking.entity';
import { SeatHold } from './entities/seat-hold.entity';
import {
  EBookingSource,
  EBookingStatus,
  ESeatHoldStatus,
} from './enums/booking.enum';
import { SeatGateway } from './seat.gateway';
import { GuestInfoDto } from './dto/guest-info.dto';
import { findSingleSeatGaps } from './utils/seat-gap';
import { getSeatLockOwner, isBookingOwner } from './utils/booking-owner';
import {
  BookingActor,
  IGuestActor,
  isGuest,
  SeatOwner,
  seatOwnerWhere,
  toSeatOwner,
} from '../../core/security/guest/booking-actor';
import { Movie } from '../movie/entities/movie.entity';

export interface IHoldSeatsResponse {
  showtimeId: number;
  seatIds: number[];
  expiredAt: Date;
}

export interface IActiveSeatHoldResponse {
  seatIds: number[];
  expiredAt: Date | null;
}

export interface IShowtimeSeatsResponse {
  heldSeatIds: number[];
  bookedSeatIds: number[];
  allUnavailableSeatIds: number[];
}

// Tình trạng hoàn tiền cho khách xem, không kèm ghi chú nội bộ của quản lý
export type BookingRefund = Pick<
  Refund,
  | 'id'
  | 'method'
  | 'amount'
  | 'reason'
  | 'status'
  | 'refundCode'
  | 'refundedAt'
  | 'createdAt'
>;

export type BookingDetail = Booking & {
  refunds: BookingRefund[];
  scheduleChange: ScheduleChange | null;
};

// Giá đã tính của một ghế trong đơn
export interface IPricedSeat {
  seatId: number;
  seatType: ESeatType;
  audienceType: EAudienceType;
  price: number;
}

export interface IBookingQuote {
  tickets: IPricedSeat[];
  ticketTotal: number;
  concessionTotal: number;
  promotionDiscount: number;
  pointsUsed: number;
  pointsDiscount: number;
  totalAmount: number;
}

interface IPreparedOrder {
  uniqueSeatIds: number[];
  showtime: Showtime;
  seats: Seat[];
  basePrice: TicketPrice;
  pricedSeats: IPricedSeat[];
  ticketTotal: number;
  concessionItems: IComputedConcessionItem[];
  concessionTotal: number;
  redeemProduct: ConcessionProduct | null;
}

interface IOrderTotals {
  promotionId: number | undefined;
  promotionDiscount: number;
  pointsUsed: number;
  pointsDiscountAmount: number;
  totalAmount: number;
}

export interface IUpdateConcessionsResponse {
  ticketTotal: number;
  concessionTotal: number;
  promotionDiscount: number;
  pointsDiscountAmount: number;
  comboRedeemAmount: number;
  totalDiscountAmount: number;
  pointsUsed: number;
  totalAmount: number;
  estimatedPointsEarned: number;
  loyaltyPoints: number;
}

interface IComputedConcessionItem {
  productId: number;
  productName: string;
  quantity: number;
  unitPrice: number;
  subtotal: number;
}

const SEAT_HOLD_TTL_SECONDS = 300;
const SEAT_HOLD_DURATION_MS = SEAT_HOLD_TTL_SECONDS * 1000;
// Thời gian tối đa giữ khóa tuần tự hóa các yêu cầu giữ ghế của cùng một khách
const SEAT_HOLD_LOCK_TTL_SECONDS = 10;
const LOYALTY_EARN_RATE = 0.1;
const LOYALTY_POINT_VALUE = 1;
const LOYALTY_MAX_DISCOUNT_RATE = 0.2;
// QUY TẮC NGHIỆP VỤ: quầy bán thêm được một lúc sau giờ chiếu, khách mua online thì không
export const COUNTER_LATE_SALE_MINUTES = 15;
const VIETNAM_OFFSET = '+07:00';

@Injectable()
export class BookingService {
  private readonly logger = new Logger(BookingService.name);

  constructor(
    @InjectRepository(Booking)
    private readonly bookingRepository: Repository<Booking>,
    @InjectRepository(BookingConcession)
    private readonly bookingConcessionRepository: Repository<BookingConcession>,
    @InjectRepository(SeatHold)
    private readonly seatHoldRepository: Repository<SeatHold>,
    @InjectRepository(Seat)
    private readonly seatRepository: Repository<Seat>,
    @InjectRepository(Ticket)
    private readonly ticketRepository: Repository<Ticket>,
    @InjectRepository(Showtime)
    private readonly showtimeRepository: Repository<Showtime>,
    @InjectRepository(ConcessionProduct)
    private readonly concessionProductRepository: Repository<ConcessionProduct>,
    @InjectRepository(ConcessionStock)
    private readonly concessionStockRepository: Repository<ConcessionStock>,
    @InjectRepository(Promotion)
    private readonly promotionRepository: Repository<Promotion>,
    @InjectRepository(User)
    private readonly userRepository: Repository<User>,
    @InjectDataSource()
    private readonly dataSource: DataSource,
    private readonly redisService: RedisService,
    private readonly pricingService: PricingService,
    @Optional() private readonly seatGateway: SeatGateway,
    private readonly eventEmitter: EventEmitter2,
  ) {}

  // ─── SEAT HOLD & RELEASE ──────────────────────────────────────────────

  /**
   * Giữ ghế tạm thời trong 5 phút bằng Lua script atomic trên Redis kết hợp kiểm tra ghế đã bán ở PostgreSQL.
   *
   * @param owner Người giữ ghế: ID tài khoản hoặc phiên khách
   * @param dto Thông tin suất chiếu và danh sách ghế cần giữ
   * @param isCounter Bán tại quầy: nhân viên được cảnh báo trên màn hình nhưng vẫn bán được ghế chừa lẻ
   * @returns Danh sách ghế đã giữ kèm mốc thời gian hết hạn
   * @throws CustomException (400/404/409) Khi suất chiếu không khả dụng, ghế sai phòng/bảo trì hoặc ghế đã bị giữ/bán
   */
  async holdSeats(
    owner: SeatOwner,
    dto: HoldSeatsDto,
    isCounter = false,
  ): Promise<ApiResponse<IHoldSeatsResponse>> {
    // Khóa theo khách + suất chiếu để hai request song song không cùng vượt qua giới hạn ghế
    const lockKey = `seat-hold:${dto.showtimeId}:${owner}`;
    const lockToken = randomUUID();
    const isLocked = await this.redisService.acquireLock(
      lockKey,
      lockToken,
      SEAT_HOLD_LOCK_TTL_SECONDS,
    );
    if (!isLocked) {
      throw new CustomException(
        HttpStatus.CONFLICT,
        'SEAT_HOLD_IN_PROGRESS',
        'Yêu cầu giữ ghế trước đang được xử lý, vui lòng thử lại',
      );
    }

    try {
      const ownSeatIds = await this.assertSeatHoldLimit(owner, dto);
      return await this.lockAndSaveSeats(
        owner,
        dto,
        isCounter ? null : ownSeatIds,
      );
    } finally {
      await this.redisService.releaseLock(lockKey, lockToken);
    }
  }

  /**
   * Giới hạn tổng số ghế một khách đang giữ ở một suất chiếu, cộng dồn qua nhiều request.
   *
   * @returns Các ghế khách đang giữ mà chưa tạo đơn
   * @throws CustomException (409) Khi tổng ghế đang giữ vượt quá MAX_SEATS_PER_BOOKING
   */
  private async assertSeatHoldLimit(
    owner: SeatOwner,
    dto: HoldSeatsDto,
  ): Promise<number[]> {
    const now = new Date();
    const activeHolds = await this.seatHoldRepository.find({
      where: [
        {
          showtimeId: dto.showtimeId,
          ...seatOwnerWhere(owner),
          status: ESeatHoldStatus.HOLDING,
          expiredAt: MoreThan(now),
        },
        // Ghế của đơn online chưa trả tiền vẫn đang chiếm chỗ; đơn tại quầy không tính cho nhân viên
        {
          showtimeId: dto.showtimeId,
          ...seatOwnerWhere(owner),
          status: ESeatHoldStatus.CONFIRMED,
          booking: {
            status: EBookingStatus.PENDING,
            source: EBookingSource.ONLINE,
          },
        },
      ],
    });
    // Gộp ghế đang giữ với ghế mới để việc giữ lại ghế cũ không bị tính hai lần
    const totalSeatIds = new Set([
      ...activeHolds.map((hold) => hold.seatId),
      ...dto.seatIds,
    ]);
    if (totalSeatIds.size > MAX_SEATS_PER_BOOKING) {
      throw new CustomException(
        HttpStatus.CONFLICT,
        'SEAT_HOLD_LIMIT_EXCEEDED',
        `Mỗi khách chỉ được giữ tối đa ${MAX_SEATS_PER_BOOKING} ghế cho một suất chiếu`,
      );
    }
    return activeHolds
      .filter((hold) => hold.status === ESeatHoldStatus.HOLDING)
      .map((hold) => hold.seatId);
  }

  /**
   * Chặn lựa chọn chừa lại một ghế trống lẻ, vì rạp khó bán ghế đó cho ai.
   *
   * @param selectedIds Toàn bộ ghế khách sẽ giữ hoặc đặt
   * @throws CustomException (409) Khi có ghế bị bỏ lẻ mà vẫn còn cách chọn khác
   */
  private async assertNoSingleSeatGap(
    owner: SeatOwner,
    showtimeId: number,
    room: Room,
    selectedIds: number[],
  ): Promise<void> {
    const [seats, holds] = await Promise.all([
      this.seatRepository.find({
        where: { roomId: room.id, removedAt: IsNull() },
      }),
      this.seatHoldRepository.find({
        where: [
          { showtimeId, status: ESeatHoldStatus.CONFIRMED },
          {
            showtimeId,
            status: ESeatHoldStatus.HOLDING,
            expiredAt: MoreThan(new Date()),
          },
        ],
        select: ['seatId', 'userId', 'guestSessionId', 'status'],
      }),
    ]);
    // Ghế khách đang giữ mà bỏ ra khỏi lựa chọn sẽ trống lại, nên không tính là đã có người
    const takenIds = new Set(
      holds
        .filter(
          (hold) =>
            hold.status === ESeatHoldStatus.CONFIRMED ||
            (hold.userId ?? hold.guestSessionId) !== owner,
        )
        .map((hold) => hold.seatId),
    );
    const gaps = findSingleSeatGaps(
      seats,
      room.roomType,
      takenIds,
      new Set(selectedIds),
    );
    if (gaps.length > 0) {
      throw new CustomException(
        HttpStatus.CONFLICT,
        'SINGLE_SEAT_GAP',
        `Vui lòng không để trống một ghế lẻ: ${gaps.join(', ')}`,
      );
    }
  }

  private async lockAndSaveSeats(
    owner: SeatOwner,
    dto: HoldSeatsDto,
    ownSeatIds: number[] | null,
  ): Promise<ApiResponse<IHoldSeatsResponse>> {
    const uniqueSeatIds = [...new Set(dto.seatIds)];

    // Bước 1: Kiểm tra suất chiếu tồn tại, còn mở bán và chưa tới giờ chiếu
    const showtime = await this.validateBookableShowtime(
      dto.showtimeId,
      ownSeatIds === null,
    );

    // Bước 2: Xác minh toàn bộ ghế tồn tại trong đúng phòng chiếu và không đang bảo trì
    await this.validateSeatsInRoom(uniqueSeatIds, showtime.roomId);

    // Bước 3: Chặn giữ lại các ghế đã có SeatHold(CONFIRMED) hoặc đã xuất Ticket(ACTIVE) trong DB
    const [confirmedHolds, activeTickets] = await Promise.all([
      this.seatHoldRepository.find({
        where: {
          showtimeId: dto.showtimeId,
          seatId: In(uniqueSeatIds),
          status: ESeatHoldStatus.CONFIRMED,
        },
        select: ['seatId'],
      }),
      this.ticketRepository.find({
        where: {
          showtimeId: dto.showtimeId,
          seatId: In(uniqueSeatIds),
          status: ETicketStatus.ACTIVE,
        },
        select: ['seatId'],
      }),
    ]);

    const soldSeatIds = [
      ...new Set([
        ...confirmedHolds.map((h) => h.seatId),
        ...activeTickets.map((t) => t.seatId),
      ]),
    ];
    if (soldSeatIds.length > 0) {
      throw new CustomException(
        HttpStatus.CONFLICT,
        'SEAT_ALREADY_BOOKED',
        `Ghế ${soldSeatIds.join(', ')} đã được đặt trước đó`,
      );
    }

    // Khách tự đặt không được chừa một ghế lẻ; quầy vé không bị chặn
    if (ownSeatIds) {
      await this.assertNoSingleSeatGap(owner, showtime.id, showtime.room, [
        ...ownSeatIds,
        ...uniqueSeatIds,
      ]);
    }

    // Bước 4: Khóa all-or-nothing toàn bộ ghế trên Redis bằng Lua script atomic
    const lockResult = await this.redisService.holdSeatsAtomic(
      dto.showtimeId,
      uniqueSeatIds,
      owner,
      SEAT_HOLD_TTL_SECONDS,
    );

    if (!lockResult.acquired) {
      throw new CustomException(
        HttpStatus.CONFLICT,
        'SEAT_ALREADY_HELD',
        `Ghế ${lockResult.conflictedSeatIds.join(', ')} đang được giữ bởi người khác`,
      );
    }

    const now = new Date();
    const expiredAt = new Date(now.getTime() + SEAT_HOLD_DURATION_MS);

    // Bước 5: Lưu bản ghi SeatHold(HOLDING) trong transaction — tuyệt đối không xóa các SeatHold(CONFIRMED)
    try {
      await this.dataSource.transaction(async (manager) => {
        // Chỉ dọn bản ghi HOLDING/RELEASED cũ của các ghế này trước khi chèn bản ghi HOLDING mới
        await manager.delete(SeatHold, {
          showtimeId: dto.showtimeId,
          seatId: In(uniqueSeatIds),
          status: In([ESeatHoldStatus.HOLDING, ESeatHoldStatus.RELEASED]),
        });

        const newHolds = uniqueSeatIds.map((seatId) =>
          manager.create(SeatHold, {
            showtimeId: dto.showtimeId,
            seatId,
            ...seatOwnerWhere(owner),
            heldAt: now,
            expiredAt,
            status: ESeatHoldStatus.HOLDING,
          }),
        );
        await manager.save(SeatHold, newHolds);
      });
    } catch (error) {
      // Nếu ghi PostgreSQL thất bại (ví dụ race condition đụng Unique ghế CONFIRMED), nhả lại lock Redis ngay
      await this.redisService.releaseSeatsByOwner(
        dto.showtimeId,
        uniqueSeatIds,
        owner,
      );
      this.logger.error(
        `Không thể lưu SeatHold cho suất chiếu #${dto.showtimeId}`,
        error instanceof Error ? error.stack : undefined,
      );
      throw new CustomException(
        HttpStatus.CONFLICT,
        'SEAT_UNAVAILABLE',
        'Một số ghế vừa được đặt bởi người khác, vui lòng chọn lại',
      );
    }

    await this.broadcastSeatUpdate(dto.showtimeId);

    return new ApiResponse(true, 'Giữ ghế thành công (5 phút)', {
      showtimeId: dto.showtimeId,
      seatIds: uniqueSeatIds,
      expiredAt,
    });
  }

  /**
   * Chủ động nhả các ghế đang HOLDING thuộc chính người dùng khi bỏ chọn hoặc thoát màn hình.
   */
  async releaseSeats(
    owner: SeatOwner,
    dto: ReleaseSeatsDto,
  ): Promise<ApiResponse<null>> {
    const uniqueSeatIds = [...new Set(dto.seatIds)];
    await this.assertReleaseKeepsRule(owner, dto.showtimeId, uniqueSeatIds);

    // Chỉ xóa bản ghi HOLDING của chính người giữ, tuyệt đối không động tới ghế đã CONFIRMED hoặc của người khác
    await this.seatHoldRepository.delete({
      showtimeId: dto.showtimeId,
      seatId: In(uniqueSeatIds),
      ...seatOwnerWhere(owner),
      status: ESeatHoldStatus.HOLDING,
    });

    await this.redisService.releaseSeatsByOwner(
      dto.showtimeId,
      uniqueSeatIds,
      owner,
    );

    await this.broadcastSeatUpdate(dto.showtimeId);
    return new ApiResponse(true, 'Đã giải phóng ghế đang giữ', null);
  }

  /** Bỏ bớt vài ghế trong nhóm đang giữ cũng không được để lại một ghế lẻ; bỏ hết thì luôn được. */
  private async assertReleaseKeepsRule(
    owner: SeatOwner,
    showtimeId: number,
    releasedIds: number[],
  ): Promise<void> {
    const hold = await this.getMyActiveHold(owner, showtimeId);
    const remaining = (hold.data?.seatIds ?? []).filter(
      (seatId) => !releasedIds.includes(seatId),
    );
    if (remaining.length === 0) {
      return;
    }
    const showtime = await this.showtimeRepository.findOne({
      where: { id: showtimeId },
      relations: ['room'],
    });
    if (showtime?.room) {
      await this.assertNoSingleSeatGap(
        owner,
        showtimeId,
        showtime.room,
        remaining,
      );
    }
  }

  // ─── CREATE BOOKING ───────────────────────────────────────────────────

  /**
   * Xem trước số tiền của đơn bằng đúng các bước tính của lúc tạo đơn, nhưng chỉ đọc dữ liệu.
   * Không khóa mã, kho hay điểm vì khách hỏi lại nhiều lần, dễ làm nghẽn đơn thật đang tạo.
   *
   * @param actor Tài khoản hoặc khách đang giữ ghế
   * @param dto Ghế, bắp nước, mã giảm giá và điểm muốn dùng
   * @throws CustomException Cùng các lỗi như khi tạo đơn, ví dụ mã hết hạn hoặc thiếu điểm
   */
  async quoteBooking(
    actor: BookingActor,
    dto: CreateBookingDto,
  ): Promise<ApiResponse<IBookingQuote>> {
    const userId = isGuest(actor) ? null : actor.id;
    if (isGuest(actor)) {
      this.assertNoGuestDiscount(dto);
    }
    return this.calculateQuote(toSeatOwner(actor), userId, dto, false);
  }

  /** Tính tiền chung cho khách tự đặt và quầy vé, không ghi gì xuống database. */
  private async calculateQuote(
    holderId: SeatOwner,
    userId: number | null,
    dto: CreateBookingDto,
    isCounter: boolean,
  ): Promise<ApiResponse<IBookingQuote>> {
    const order = await this.prepareOrder(holderId, userId, dto, isCounter);
    const totals = await this.applyOrderDiscounts(
      this.dataSource.manager,
      userId,
      dto,
      order,
      new Date(),
      true,
    );
    return new ApiResponse(true, 'Tính tiền đơn thành công', {
      tickets: order.pricedSeats,
      ticketTotal: order.ticketTotal,
      concessionTotal: order.concessionTotal,
      promotionDiscount: totals.promotionDiscount,
      pointsUsed: totals.pointsUsed,
      pointsDiscount: totals.pointsDiscountAmount,
      totalAmount: totals.totalAmount,
    });
  }

  /** Xác minh ghế đang giữ và tính tiền trước ưu đãi, chưa thay đổi dữ liệu nào. */
  private async prepareOrder(
    holderId: SeatOwner,
    userId: number | null,
    dto: CreateBookingDto,
    isCounter = false,
  ): Promise<IPreparedOrder> {
    const uniqueSeatIds = [...new Set(dto.seatIds)];

    // Bước 1: Kiểm tra chủ sở hữu toàn bộ ghế trong 1 round-trip MGET tới Redis
    const seatHolders = await this.redisService.getSeatHolders(
      dto.showtimeId,
      uniqueSeatIds,
    );
    const invalidSeatIds = uniqueSeatIds.filter(
      (seatId) => seatHolders.get(seatId) !== holderId,
    );
    if (invalidSeatIds.length > 0) {
      throw new CustomException(
        HttpStatus.CONFLICT,
        'SEAT_NOT_HELD',
        `Ghế ${invalidSeatIds.join(', ')} chưa được giữ hoặc đã hết thời gian giữ`,
      );
    }

    // Bước 2: Kiểm tra suất chiếu còn mở bán và tất cả ghế thuộc đúng phòng chiếu
    const showtime = await this.validateBookableShowtime(
      dto.showtimeId,
      isCounter,
    );
    const seats = await this.validateSeatsInRoom(
      uniqueSeatIds,
      showtime.roomId,
    );

    if (!isCounter) {
      await this.assertOrderKeepsRule(holderId, showtime, uniqueSeatIds);
    }

    // Bước 3: Tính giá từng ghế theo loại ghế, suất chiếu và loại vé
    const { basePrice, pricedSeats } = await this.priceSeats(
      showtime,
      seats,
      dto.audiences ?? [],
    );
    const ticketTotal = pricedSeats.reduce((sum, seat) => sum + seat.price, 0);

    // Bước 4: Nạp giá bắp nước và kiểm tra tài khoản sử dụng điểm
    const { concessionItems } = await this.prepareConcessionItems(
      dto.concessions ?? [],
      showtime.room.cinemaId,
    );

    if (
      !userId &&
      (dto.redeemConcessionId || (dto.pointsToUse && dto.pointsToUse > 0))
    ) {
      throw new CustomException(
        HttpStatus.BAD_REQUEST,
        'USER_REQUIRED',
        'Phải cung cấp tài khoản khách hàng để sử dụng điểm tích lũy',
      );
    }

    let redeemProduct: ConcessionProduct | null = null;
    if (userId && dto.redeemConcessionId) {
      redeemProduct = await this.concessionProductRepository.findOne({
        where: { id: dto.redeemConcessionId, isActive: true },
      });
      if (!redeemProduct) {
        throw new CustomException(
          HttpStatus.NOT_FOUND,
          'PRODUCT_NOT_FOUND',
          'Sản phẩm combo đổi điểm không tồn tại hoặc đã ngừng kinh doanh',
        );
      }

      // Gộp combo đổi điểm vào danh sách bắp nước nếu khách chưa thêm sẵn sản phẩm đó
      const existingCombo = concessionItems.find(
        (item) => item.productId === redeemProduct!.id,
      );
      if (!existingCombo) {
        concessionItems.push({
          productId: redeemProduct.id,
          productName: redeemProduct.name,
          quantity: 1,
          unitPrice: redeemProduct.price,
          subtotal: redeemProduct.price,
        });
      }
    }

    const concessionTotal = concessionItems.reduce(
      (sum, item) => sum + item.subtotal,
      0,
    );

    return {
      uniqueSeatIds,
      showtime,
      seats,
      basePrice,
      pricedSeats,
      ticketTotal,
      concessionItems,
      concessionTotal,
      redeemProduct,
    };
  }

  /** Giữ một nhóm hợp lệ rồi chỉ đặt một phần cũng có thể để lại ghế lẻ, nên kiểm tra lại phần được đặt. */
  private async assertOrderKeepsRule(
    owner: SeatOwner,
    showtime: Showtime,
    seatIds: number[],
  ): Promise<void> {
    const heldCount = await this.seatHoldRepository.count({
      where: {
        showtimeId: showtime.id,
        ...seatOwnerWhere(owner),
        status: ESeatHoldStatus.HOLDING,
        expiredAt: MoreThan(new Date()),
      },
    });
    if (heldCount > seatIds.length) {
      await this.assertNoSingleSeatGap(
        owner,
        showtime.id,
        showtime.room,
        seatIds,
      );
    }
  }

  /**
   * Tính giá cho từng ghế của đơn.
   *
   * @param audiences Loại vé khách chọn; ghế không nêu là vé người lớn
   * @throws CustomException (400) Khi chưa cài giá, chọn sai ghế hoặc loại vé không bán cho ghế hay phim này
   */
  private async priceSeats(
    showtime: Showtime,
    seats: Seat[],
    audiences: SeatAudienceDto[],
  ): Promise<{ basePrice: TicketPrice; pricedSeats: IPricedSeat[] }> {
    const { room, movie } = showtime;
    const target = {
      roomType: room.roomType,
      format: showtime.format,
      startTime: new Date(showtime.publicStartTime),
    };
    const rules = await this.pricingService.loadRules();
    const basePrice = findBasePrice(rules, target);
    if (!basePrice) {
      throw new CustomException(
        HttpStatus.BAD_REQUEST,
        'TICKET_PRICE_NOT_FOUND',
        'Chưa cấu hình giá vé cho loại phòng và ngày chiếu này',
      );
    }

    const audienceBySeat = new Map(
      audiences.map((item) => [item.seatId, item.audienceType]),
    );
    if (audiences.some((item) => !seats.some((s) => s.id === item.seatId))) {
      throw new CustomException(
        HttpStatus.BAD_REQUEST,
        'AUDIENCE_SEAT_MISMATCH',
        'Loại vé được chọn cho ghế không có trong đơn',
      );
    }

    const pricedSeats = seats.map((seat): IPricedSeat => {
      const seatType = resolveSeatType(seat, room.roomType);
      const audienceType = audienceBySeat.get(seat.id) ?? EAudienceType.ADULT;
      if (
        seatType === ESeatType.COUPLE &&
        audienceType !== EAudienceType.ADULT
      ) {
        throw new CustomException(
          HttpStatus.BAD_REQUEST,
          'COUPLE_SEAT_ADULT_ONLY',
          'Ghế đôi chỉ bán theo giá người lớn',
        );
      }
      if (
        audienceType === EAudienceType.CHILD &&
        !canSellChildTicket(movie.ageRating)
      ) {
        throw new CustomException(
          HttpStatus.BAD_REQUEST,
          'CHILD_TICKET_NOT_ALLOWED',
          `Phim ${movie.ageRating} không dành cho trẻ em dưới 13 tuổi`,
        );
      }
      return {
        seatId: seat.id,
        seatType,
        audienceType,
        price: calculateSeatPrice(
          rules,
          target,
          basePrice,
          seatType,
          audienceType,
        ),
      };
    });
    return { basePrice, pricedSeats };
  }

  /**
   * Tính ưu đãi của đơn. Khi tạo đơn thì tăng lượt mã, trừ kho và trừ điểm trong transaction của nơi gọi;
   * khi xem trước (isPreview) thì chỉ kiểm tra cùng điều kiện, không ghi gì.
   */
  private async applyOrderDiscounts(
    manager: EntityManager,
    userId: number | null,
    dto: CreateBookingDto,
    order: IPreparedOrder,
    now: Date,
    isPreview = false,
  ): Promise<IOrderTotals> {
    const subtotal = order.ticketTotal + order.concessionTotal;

    // 5a. Áp mã khuyến mãi nếu khách nhập (kiểm tra ngày VN, ràng buộc phim và tăng usedCount atomic)
    let promotionDiscount = 0;
    let promotionId: number | undefined;

    if (dto.promotionCode && dto.promotionCode.trim().length > 0) {
      const promoResult = await this.applyPromotionInTransaction(
        manager,
        dto.promotionCode.trim(),
        order.showtime,
        subtotal,
        now,
        userId,
        isPreview,
      );
      promotionId = promoResult.promotionId;
      promotionDiscount = promoResult.discountAmount;
    }

    // 5b. Trừ tồn kho bắp nước atomic theo thứ tự productId tăng dần để chống deadlock và overselling
    await this.deductConcessionStocksInTransaction(
      manager,
      order.showtime.room.cinemaId,
      order.concessionItems,
      isPreview,
    );

    // 5c. Khóa dòng User và trừ điểm tích lũy atomic (có quote ngoặc kép "loyaltyPoints" chuẩn PostgreSQL)
    let pointsDiscountAmount = 0;
    let pointsUsed = 0;
    if (
      userId &&
      (order.redeemProduct || (dto.pointsToUse && dto.pointsToUse > 0))
    ) {
      const loyaltyResult = await this.deductLoyaltyPointsInTransaction(
        manager,
        userId,
        subtotal,
        // Điểm chỉ trả phần còn lại sau mã ưu đãi, để khách không mất điểm vô ích
        subtotal - promotionDiscount,
        order.redeemProduct,
        dto.pointsToUse ?? 0,
        isPreview,
      );
      pointsUsed = loyaltyResult.pointsUsed;
      pointsDiscountAmount = loyaltyResult.pointsDiscountAmount;
    } else if (userId) {
      const existingUser = await manager.findOne(User, {
        where: { id: userId },
        select: ['id'],
      });
      if (!existingUser) {
        throw new CustomException(
          HttpStatus.NOT_FOUND,
          'USER_NOT_FOUND',
          'Không tìm thấy tài khoản khách hàng',
        );
      }
    }

    const totalAmount = Math.max(
      subtotal - promotionDiscount - pointsDiscountAmount,
      0,
    );
    return {
      promotionId,
      promotionDiscount,
      pointsUsed,
      pointsDiscountAmount,
      totalAmount,
    };
  }

  /**
   * Tạo đơn đặt vé mới sau khi xác minh khóa ghế trên Redis bằng 1 lệnh MGET
   * và thực thi toàn bộ trừ tồn kho, tăng lượt voucher, trừ điểm tích lũy, chốt ghế trong 1 PostgreSQL Transaction.
   *
   * @param userId ID khách hàng (null nếu khách vãng lai mua tại quầy)
   * @param dto Thông tin ghế, bắp nước, mã giảm giá và điểm tích lũy
   * @param staffId ID nhân viên bán tại quầy (nếu có)
   * @param guest Phiên khách khi người mua không có tài khoản
   * @returns Đơn đặt vé mới ở trạng thái PENDING kèm hạn thanh toán 5 phút
   * @throws CustomException (409) Khi khách còn một đơn online đang chờ thanh toán
   */
  async createBooking(
    userId: number | null,
    dto: CreateBookingDto,
    staffId?: number,
    guest?: IGuestActor,
  ): Promise<ApiResponse<Booking>> {
    const holderId = staffId ?? userId ?? guest?.guestSessionId;
    if (!holderId) {
      throw new CustomException(
        HttpStatus.UNAUTHORIZED,
        'UNAUTHORIZED',
        'Không xác định được người giữ ghế',
      );
    }

    if (guest) {
      this.assertNoGuestDiscount(dto);
    }

    // Bước 1-4: Kiểm tra ghế đang giữ và tính tiền trước ưu đãi từ database
    const order = await this.prepareOrder(
      holderId,
      userId,
      dto,
      staffId !== undefined,
    );
    const { uniqueSeatIds, showtime, seats, concessionItems } = order;

    const buyer = guest
      ? await this.checkGuestInfo(dto.guest, showtime.movie)
      : null;
    const now = new Date();
    const expiredAt = new Date(now.getTime() + SEAT_HOLD_DURATION_MS);
    const bookingCode = this.generateBookingCode();
    // Ép cứng nguồn đơn theo vai trò gọi API để chống giả mạo source=OFFLINE từ khách hàng
    const bookingSource = staffId
      ? EBookingSource.OFFLINE
      : EBookingSource.ONLINE;

    let savedBookingId = 0;
    let finalTotalAmount = 0;
    let finalPointsUsed = 0;

    // Bước 5: Thực thi toàn bộ kiểm tra & cập nhật (promotion, tồn kho, điểm, booking, ghế) trong 1 PostgreSQL Transaction
    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
      // Khách tự đặt chỉ được có một đơn chờ; nhân viên bán cho nhiều khách nên không giới hạn
      if (userId && !staffId) {
        await this.assertNoPendingOrder(queryRunner.manager, userId);
      }
      if (guest && buyer) {
        await this.assertNoGuestPendingOrder(
          queryRunner.manager,
          guest.guestSessionId,
          buyer,
        );
      }

      // 5a-5c. Áp mã khuyến mãi, trừ kho bắp nước, trừ điểm và chốt tổng tiền
      const totals = await this.applyOrderDiscounts(
        queryRunner.manager,
        userId,
        dto,
        order,
        now,
      );
      const { promotionId, promotionDiscount, pointsDiscountAmount } = totals;
      finalPointsUsed = totals.pointsUsed;
      finalTotalAmount = totals.totalAmount;

      // 5d. Tạo bản ghi Booking ở trạng thái PENDING
      const bookingEntity = queryRunner.manager.create(Booking, {
        userId: userId ?? undefined,
        staffId: staffId ?? undefined,
        guestSessionId: guest?.guestSessionId ?? null,
        guestName: buyer?.fullName ?? null,
        guestPhone: buyer?.phone ?? null,
        guestEmail: buyer?.email ?? null,
        showtimeId: dto.showtimeId,
        promotionId,
        bookingCode,
        seatLabels: this.formatSeatLabels(seats),
        totalAmount: finalTotalAmount,
        discountAmount: promotionDiscount + pointsDiscountAmount,
        pointsUsed: finalPointsUsed,
        status: EBookingStatus.PENDING,
        source: bookingSource,
        expiredAt,
      });
      const savedBooking = await queryRunner.manager.save(
        Booking,
        bookingEntity,
      );
      savedBookingId = savedBooking.id;

      // 5e. Chuyển toàn bộ SeatHold từ HOLDING sang CONFIRMED và kiểm tra đủ số lượng để chặn 2 request song song tạo đơn rỗng
      const confirmedCount = await this.confirmSeatHolds(
        queryRunner.manager,
        { showtimeId: dto.showtimeId, ...seatOwnerWhere(holderId) },
        order,
        savedBooking.id,
        expiredAt,
      );

      if (confirmedCount !== uniqueSeatIds.length) {
        throw new CustomException(
          HttpStatus.CONFLICT,
          'SEAT_HOLD_EXPIRED',
          'Một số ghế đã hết thời gian giữ hoặc đã được đặt trong yêu cầu khác',
        );
      }

      // 5f. Lưu chi tiết bắp nước đi kèm đơn hàng
      if (concessionItems.length > 0) {
        const bookingConcessions = concessionItems.map((item) =>
          queryRunner.manager.create(BookingConcession, {
            bookingId: savedBooking.id,
            productId: item.productId,
            quantity: item.quantity,
            unitPrice: item.unitPrice,
            subtotal: item.subtotal,
          }),
        );
        await queryRunner.manager.save(BookingConcession, bookingConcessions);
      }

      await queryRunner.commitTransaction();
    } catch (error) {
      await queryRunner.rollbackTransaction();
      if (error instanceof CustomException) {
        throw error;
      }
      this.logger.error(
        `Tạo booking thất bại cho suất chiếu #${dto.showtimeId}`,
        error instanceof Error ? error.stack : undefined,
      );
      throw new CustomException(
        HttpStatus.INTERNAL_SERVER_ERROR,
        'BOOKING_CREATE_FAILED',
        'Tạo đơn đặt vé thất bại, vui lòng thử lại',
      );
    } finally {
      await queryRunner.release();
    }

    // Bước 6: Gia hạn TTL khóa ghế Redis đồng bộ với hạn thanh toán 5 phút của đơn
    await this.redisService.extendSeatHoldTTL(
      dto.showtimeId,
      uniqueSeatIds,
      holderId,
      SEAT_HOLD_TTL_SECONDS,
    );

    const fullBooking = await this.bookingRepository.findOne({
      where: { id: savedBookingId },
      relations: [
        'bookingConcessions',
        'bookingConcessions.product',
        'seatHolds',
        'seatHolds.seat',
      ],
    });

    await this.broadcastSeatUpdate(dto.showtimeId);

    if (userId) {
      const pointsMsg =
        finalPointsUsed > 0
          ? ` (Đã dùng ${finalPointsUsed.toLocaleString('vi-VN')} điểm tích lũy)`
          : '';
      this.eventEmitter.emit('notification.create', {
        userId,
        subject: staffId
          ? 'Quầy vé vừa tạo đơn cho bạn'
          : 'Đơn đặt vé chờ thanh toán',
        content: staffId
          ? `Nhân viên quầy vé vừa tạo đơn ${bookingCode} cho tài khoản của bạn, số tiền ${finalTotalAmount.toLocaleString('vi-VN')} VNĐ.${pointsMsg}`
          : `Bạn đã tạo đơn đặt vé mã ${bookingCode}. Vui lòng thanh toán ${finalTotalAmount.toLocaleString('vi-VN')} VNĐ trong vòng 5 phút để hoàn tất.${pointsMsg}`,
        type: ENotificationType.SYSTEM,
        link: '/booking-history',
      });
    }

    return new ApiResponse(true, 'Tạo đơn đặt vé thành công', fullBooking!);
  }

  /**
   * Chốt ghế vào đơn kèm giá và loại vé, admin đổi bảng giá sau đó không ảnh hưởng đơn.
   * Ghế cùng giá và cùng loại vé được cập nhật chung một lệnh.
   *
   * @returns Số ghế thật sự còn giữ được; ít hơn số ghế của đơn nghĩa là có ghế đã hết hạn
   */
  private async confirmSeatHolds(
    manager: EntityManager,
    holder: FindOptionsWhere<SeatHold>,
    order: IPreparedOrder,
    bookingId: number,
    expiredAt: Date,
  ): Promise<number> {
    const groups = new Map<string, IPricedSeat[]>();
    for (const seat of order.pricedSeats) {
      const key = `${seat.audienceType}:${seat.price}`;
      groups.set(key, [...(groups.get(key) ?? []), seat]);
    }
    let confirmedCount = 0;
    for (const group of groups.values()) {
      const result = await manager.update(
        SeatHold,
        {
          ...holder,
          seatId: In(group.map((seat) => seat.seatId)),
          status: ESeatHoldStatus.HOLDING,
          expiredAt: MoreThan(new Date()),
        },
        {
          bookingId,
          status: ESeatHoldStatus.CONFIRMED,
          expiredAt,
          price: group[0].price,
          audienceType: group[0].audienceType,
          ticketPriceId: order.basePrice.id,
        },
      );
      confirmedCount += result.affected ?? 0;
    }
    return confirmedCount;
  }

  // ─── CANCEL BOOKING ───────────────────────────────────────────────────

  /**
   * Hủy đơn đặt vé đang ở trạng thái PENDING trong 1 PostgreSQL Transaction:
   * nhả SeatHold, hoàn điểm tích lũy, hoàn lượt voucher, hoàn tồn kho bắp nước và phát socket cập nhật ghế.
   *
   * @param bookingId ID đơn đặt vé cần hủy
   * @param currentUser Thông tin người dùng thực hiện yêu cầu (chống IDOR)
   * @returns Phản hồi hủy đơn thành công
   */
  async cancelBooking(
    bookingId: number,
    currentUser: BookingActor,
  ): Promise<ApiResponse<null>> {
    let releasedShowtimeId = 0;
    let releasedSeatIds: number[] = [];
    let releasedHolderId: SeatOwner | null = null;
    let bookingCode = '';
    let ownerUserId: number | null = null;

    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
      // Bước 1: Khóa hàng Booking bằng pessimistic_write để chống đua với IPN thanh toán hoặc cron hết hạn
      const lockedBooking = await queryRunner.manager.findOne(Booking, {
        where: { id: bookingId },
        lock: { mode: 'pessimistic_write' },
      });

      if (!lockedBooking) {
        throw new CustomException(
          HttpStatus.NOT_FOUND,
          'BOOKING_NOT_FOUND',
          'Không tìm thấy đơn đặt vé',
        );
      }

      // Bước 2: Kiểm tra quyền sở hữu (chống IDOR: chủ đơn, nhân viên tạo đơn hoặc ADMIN)
      const isAuthorized =
        isBookingOwner(lockedBooking, currentUser) ||
        currentUser.role === EUserRole.ADMIN;
      if (!isAuthorized) {
        throw new CustomException(
          HttpStatus.FORBIDDEN,
          'FORBIDDEN',
          'Bạn không có quyền hủy đơn đặt vé này',
        );
      }

      if (lockedBooking.status !== EBookingStatus.PENDING) {
        throw new CustomException(
          HttpStatus.BAD_REQUEST,
          'CANNOT_CANCEL_BOOKING',
          'Chỉ có thể hủy đơn đặt vé đang chờ thanh toán',
        );
      }

      bookingCode = lockedBooking.bookingCode;
      ownerUserId = lockedBooking.userId ?? null;
      releasedShowtimeId = lockedBooking.showtimeId;
      releasedHolderId = getSeatLockOwner(lockedBooking);

      // Bước 3: Đóng đơn rồi trả ghế, điểm, lượt mã giảm giá và kho bắp nước như khi đơn hết hạn
      await queryRunner.manager.update(
        Booking,
        { id: lockedBooking.id },
        { status: EBookingStatus.CANCELLED },
      );
      releasedSeatIds = await restoreBookingResources(
        queryRunner.manager,
        lockedBooking,
      );

      await queryRunner.commitTransaction();
    } catch (error) {
      await queryRunner.rollbackTransaction();
      if (error instanceof CustomException) {
        throw error;
      }
      this.logger.error(
        `Hủy đơn đặt vé #${bookingId} thất bại`,
        error instanceof Error ? error.stack : undefined,
      );
      throw new CustomException(
        HttpStatus.INTERNAL_SERVER_ERROR,
        'BOOKING_CANCEL_FAILED',
        'Không thể hủy đơn đặt vé, vui lòng thử lại',
      );
    } finally {
      await queryRunner.release();
    }

    // Bước 4: Nhả khóa ghế Redis theo đúng chủ sở hữu và đồng bộ sơ đồ ghế realtime
    if (releasedSeatIds.length > 0 && releasedHolderId) {
      await this.redisService.releaseSeatsByOwner(
        releasedShowtimeId,
        releasedSeatIds,
        releasedHolderId,
      );
    }
    await this.broadcastSeatUpdate(releasedShowtimeId);

    if (ownerUserId) {
      this.eventEmitter.emit('notification.create', {
        userId: ownerUserId,
        subject: 'Đã hủy đơn đặt vé',
        content: `Đơn đặt vé ${bookingCode} đã được hủy. Ghế và điểm tích lũy (nếu có) đã được hoàn trả.`,
        type: ENotificationType.SYSTEM,
        link: '/booking-history',
      });
    }

    return new ApiResponse(true, 'Hủy đơn đặt vé thành công', null);
  }

  // ─── QUERIES ──────────────────────────────────────────────────────────

  /**
   * Xem chi tiết đơn đặt vé kèm mã QR vé điện tử (kiểm tra quyền sở hữu chống IDOR).
   */
  async getBookingDetail(
    bookingId: number,
    currentUser: BookingActor,
  ): Promise<ApiResponse<BookingDetail>> {
    const booking = await this.bookingRepository.findOne({
      where: { id: bookingId },
      relations: [
        'user',
        'staff',
        'showtime',
        'showtime.movie',
        'showtime.room',
        'showtime.room.cinema',
        'seatHolds',
        'seatHolds.seat',
        'tickets',
        'tickets.seat',
        'bookingConcessions',
        'bookingConcessions.product',
        'payment',
        'promotion',
      ],
    });

    if (!booking) {
      throw new CustomException(
        HttpStatus.NOT_FOUND,
        'BOOKING_NOT_FOUND',
        'Không tìm thấy đơn đặt vé',
      );
    }

    if (
      !isBookingOwner(booking, currentUser) &&
      !canOperateCinema(currentUser, booking.showtime?.room?.cinemaId)
    ) {
      throw new CustomException(
        HttpStatus.FORBIDDEN,
        'FORBIDDEN',
        'Bạn không có quyền xem đơn đặt vé này',
      );
    }

    const [refunds, scheduleChange] = await Promise.all([
      this.dataSource.getRepository(Refund).find({
        where: { bookingId },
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
        .findOne({ where: { bookingId } }),
    ]);
    return new ApiResponse(true, 'Lấy chi tiết đơn đặt vé thành công', {
      ...booking,
      refunds,
      scheduleChange,
    });
  }

  /**
   * Khôi phục phiên giữ ghế của chính tài khoản mà không gia hạn khóa.
   * @param owner Chủ phiên lấy từ token hoặc cookie khách, không nhận từ client.
   * @param showtimeId Suất chiếu cần đối chiếu.
   * @returns Ghế còn khóa và thời hạn sớm nhất của nhóm.
   */
  async getMyActiveHold(
    owner: SeatOwner | null,
    showtimeId: number,
  ): Promise<ApiResponse<IActiveSeatHoldResponse>> {
    // Người mới vào trang, chưa đăng nhập và chưa giữ ghế nào
    if (owner === null) {
      return new ApiResponse(true, 'Chưa giữ ghế nào', {
        seatIds: [],
        expiredAt: null,
      });
    }
    const now = new Date();
    const holds = await this.seatHoldRepository.find({
      where: {
        showtimeId,
        ...seatOwnerWhere(owner),
        status: ESeatHoldStatus.HOLDING,
        expiredAt: MoreThan(now),
      },
      select: ['seatId', 'expiredAt'],
      order: { expiredAt: 'ASC', seatId: 'ASC' },
    });
    // Một bản ghi DB còn hạn chưa đủ: khóa Redis có thể đã mất hoặc đổi chủ.
    const holders = await this.redisService.getSeatHolders(
      showtimeId,
      holds.map((hold) => hold.seatId),
    );
    const activeHolds = holds.filter(
      (hold) =>
        holders.get(hold.seatId) === owner &&
        hold.expiredAt.getTime() > Date.now(),
    );

    return new ApiResponse(true, 'Đã kiểm tra phiên giữ ghế', {
      seatIds: activeHolds.map((hold) => hold.seatId),
      expiredAt: activeHolds[0]?.expiredAt ?? null,
    });
  }

  /** Đơn đang chờ thanh toán của phiên khách, null khi không có. */
  async getGuestPendingOrder(
    guestSessionId: string | null,
  ): Promise<ApiResponse<Booking | null>> {
    const order = guestSessionId
      ? await this.bookingRepository.findOne({
          where: {
            guestSessionId,
            status: EBookingStatus.PENDING,
            expiredAt: MoreThan(new Date()),
          },
          relations: ['seatHolds'],
          order: { id: 'DESC' },
        })
      : null;
    return new ApiResponse(true, 'Đã kiểm tra đơn đang chờ', order);
  }

  /**
   * Chuyển ghế khách đã giữ trước khi đăng nhập sang tài khoản, không gia hạn thời gian giữ.
   *
   * @param user Tài khoản vừa đăng nhập, kèm phiên khách trên cùng trình duyệt
   * @throws CustomException (409) Khi tài khoản sẽ giữ quá số ghế cho phép hoặc ghế vừa hết hạn
   */
  async claimGuestHold(
    user: IAuthenticatedUser,
    showtimeId: number,
  ): Promise<ApiResponse<IActiveSeatHoldResponse>> {
    const guestHold = await this.getMyActiveHold(
      user.guestSessionId ?? null,
      showtimeId,
    );
    const seatIds = guestHold.data?.seatIds ?? [];
    if (!user.guestSessionId || seatIds.length === 0) {
      return this.getMyActiveHold(user.id, showtimeId);
    }

    await this.assertSeatHoldLimit(user.id, { showtimeId, seatIds });
    const isMoved = await this.redisService.transferSeats(
      showtimeId,
      seatIds,
      user.guestSessionId,
      user.id,
    );
    if (!isMoved) {
      throw new CustomException(
        HttpStatus.CONFLICT,
        'SEAT_HOLD_EXPIRED',
        'Ghế đã hết thời gian giữ, vui lòng chọn lại',
      );
    }
    await this.seatHoldRepository.update(
      {
        showtimeId,
        seatId: In(seatIds),
        guestSessionId: user.guestSessionId,
        status: ESeatHoldStatus.HOLDING,
      },
      { userId: user.id, guestSessionId: null },
    );
    return this.getMyActiveHold(user.id, showtimeId);
  }

  async getBookedSeatsForShowtime(
    showtimeId: number,
  ): Promise<ApiResponse<IShowtimeSeatsResponse>> {
    const heldSeatIds = await this.redisService.getHeldSeatIds(showtimeId);

    const bookedSeats = await this.seatHoldRepository.find({
      where: {
        showtimeId,
        status: ESeatHoldStatus.CONFIRMED,
      },
      select: ['seatId'],
    });
    const bookedSeatIds = bookedSeats.map((h) => h.seatId);

    return new ApiResponse(true, 'Lấy danh sách ghế đã đặt/giữ thành công', {
      heldSeatIds,
      bookedSeatIds,
      allUnavailableSeatIds: [...new Set([...heldSeatIds, ...bookedSeatIds])],
    });
  }

  /**
   * Danh sách đơn có tìm kiếm và lọc. Nhân viên chỉ thấy đơn của rạp mình phụ trách.
   *
   * @param query Từ khóa, trạng thái, ngày đặt, rạp và phân trang
   * @param currentUser Người đang xem, lấy từ JWT
   */
  async getAllBookings(
    query: GetBookingsQueryDto,
    currentUser: IAuthenticatedUser,
  ): Promise<ApiResponse<Booking[]>> {
    const { page, pageSize, search, status, date } = query;
    const cinemaId = getStaffCinemaId(currentUser) ?? query.cinemaId;

    const builder = this.bookingRepository
      .createQueryBuilder('booking')
      .leftJoinAndSelect('booking.user', 'user')
      .leftJoinAndSelect('booking.staff', 'staff')
      .leftJoinAndSelect('booking.showtime', 'showtime')
      .leftJoinAndSelect('showtime.movie', 'movie')
      .leftJoinAndSelect('showtime.room', 'room')
      .leftJoinAndSelect('room.cinema', 'cinema')
      .leftJoinAndSelect('booking.seatHolds', 'seatHold')
      .leftJoinAndSelect('seatHold.seat', 'seat')
      .leftJoinAndSelect('booking.payment', 'payment')
      .orderBy('booking.createdAt', 'DESC')
      .addOrderBy('booking.id', 'DESC')
      .skip((page - 1) * pageSize)
      .take(pageSize);

    if (cinemaId) {
      builder.andWhere('room.cinemaId = :cinemaId', { cinemaId });
    }
    if (status) {
      builder.andWhere('booking.status = :status', { status });
    }
    if (date) {
      // Ngày đặt tính theo giờ Việt Nam
      const day = date.slice(0, 10);
      builder.andWhere('booking.createdAt BETWEEN :dayStart AND :dayEnd', {
        dayStart: this.parseDateStartVN(day),
        dayEnd: this.parseDateEndVN(day),
      });
    }
    if (search) {
      // Thoát ký tự đại diện để % và _ được tìm như chữ thường
      const keyword = `%${search.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
      builder.andWhere(
        '(booking.bookingCode ILIKE :keyword OR user.email ILIKE :keyword OR user.phone ILIKE :keyword OR booking.guestEmail ILIKE :keyword OR booking.guestPhone ILIKE :keyword OR booking.guestName ILIKE :keyword)',
        { keyword },
      );
    }

    const [bookings, totalItems] = await builder.getManyAndCount();
    return new ApiResponse(true, 'Lấy danh sách đặt vé thành công', bookings, {
      page,
      pageSize,
      totalItems,
      totalPages: Math.ceil(totalItems / pageSize),
    });
  }

  async getUserBookingHistory(
    userId: number,
    query: PaginationQueryDto,
  ): Promise<ApiResponse<Booking[]>> {
    const { page, pageSize } = query;
    const skip = (page - 1) * pageSize;

    const [bookings, totalItems] = await this.bookingRepository.findAndCount({
      where: { userId },
      relations: [
        'showtime',
        'showtime.movie',
        'showtime.room',
        'showtime.room.cinema',
        'seatHolds',
        'seatHolds.seat',
        'tickets',
        'tickets.seat',
        'bookingConcessions',
        'bookingConcessions.product',
        'payment',
      ],
      order: { createdAt: 'DESC', id: 'DESC' },
      skip,
      take: pageSize,
    });

    const totalPages = Math.ceil(totalItems / pageSize);
    return new ApiResponse(true, 'Lấy lịch sử đặt vé thành công', bookings, {
      page,
      pageSize,
      totalItems,
      totalPages,
    });
  }

  // ─── UPDATE CONCESSIONS ON PENDING BOOKING ────────────────────────────

  /**
   * Cập nhật danh sách bắp nước và điểm tích lũy cho đơn PENDING còn hạn trong PostgreSQL Transaction,
   * đồng bộ delta tồn kho bắp nước và số dư điểm tích lũy an toàn.
   */
  async updateBookingConcessions(
    bookingId: number,
    currentUser: IAuthenticatedUser,
    dto: UpdateBookingConcessionsDto,
  ): Promise<ApiResponse<IUpdateConcessionsResponse>> {
    // Bước 1: Chuẩn bị danh sách bắp nước mới từ DB (không tin giá từ client)
    const { concessionItems } = await this.prepareConcessionItems(
      dto.concessions ?? [],
      null,
    );

    let redeemProduct: ConcessionProduct | null = null;
    if (dto.redeemConcessionId) {
      redeemProduct = await this.concessionProductRepository.findOne({
        where: { id: dto.redeemConcessionId, isActive: true },
      });
      if (!redeemProduct) {
        throw new CustomException(
          HttpStatus.NOT_FOUND,
          'PRODUCT_NOT_FOUND',
          'Sản phẩm combo đổi điểm không tồn tại hoặc đã ngừng kinh doanh',
        );
      }

      const alreadyInList = concessionItems.some(
        (item) => item.productId === redeemProduct!.id,
      );
      if (!alreadyInList) {
        concessionItems.push({
          productId: redeemProduct.id,
          productName: redeemProduct.name,
          quantity: 1,
          unitPrice: redeemProduct.price,
          subtotal: redeemProduct.price,
        });
      }
    }

    const newConcessionTotal = concessionItems.reduce(
      (sum, item) => sum + item.subtotal,
      0,
    );

    let resultPayload: IUpdateConcessionsResponse | null = null;
    let notifyUserId: number | null = null;

    // Bước 2: Mở transaction khóa Booking, tính lại giá vé + delta tồn kho + delta điểm
    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
      const booking = await queryRunner.manager.findOne(Booking, {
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

      const isAuthorized =
        booking.userId === currentUser.id ||
        booking.staffId === currentUser.id ||
        currentUser.role === EUserRole.ADMIN;
      if (!isAuthorized) {
        throw new CustomException(
          HttpStatus.FORBIDDEN,
          'FORBIDDEN',
          'Bạn không có quyền cập nhật đơn này',
        );
      }

      if (booking.status !== EBookingStatus.PENDING) {
        throw new CustomException(
          HttpStatus.BAD_REQUEST,
          'INVALID_STATUS',
          'Chỉ có thể cập nhật đơn đang chờ thanh toán',
        );
      }

      if (booking.expiredAt && booking.expiredAt.getTime() <= Date.now()) {
        throw new CustomException(
          HttpStatus.BAD_REQUEST,
          'BOOKING_EXPIRED',
          'Đơn đặt vé đã hết thời gian thanh toán',
        );
      }

      // Tải các quan hệ phục vụ tái tính giá vé, khuyến mãi và delta tồn kho
      const [oldConcessions, seatHolds, showtime, promotion] =
        await Promise.all([
          queryRunner.manager.find(BookingConcession, {
            where: { bookingId: booking.id },
          }),
          queryRunner.manager.find(SeatHold, {
            where: { bookingId: booking.id },
            relations: ['seat', 'seat.room'],
          }),
          queryRunner.manager.findOne(Showtime, {
            where: { id: booking.showtimeId },
            relations: ['room'],
          }),
          booking.promotionId
            ? queryRunner.manager.findOne(Promotion, {
                where: { id: booking.promotionId },
              })
            : Promise.resolve(null),
        ]);

      if (!showtime) {
        throw new CustomException(
          HttpStatus.NOT_FOUND,
          'SHOWTIME_NOT_FOUND',
          'Không tìm thấy suất chiếu của đơn hàng',
        );
      }

      // Tiền vé lấy từ giá đã chốt trên từng ghế, không suy ngược từ tổng tiền vì tổng có thể đã bị kẹp về 0
      const ticketTotal = await this.sumLockedTicketPrices(seatHolds, showtime);

      // Điều chỉnh tồn kho bắp nước theo delta giữa danh sách cũ và danh sách mới
      await this.applyConcessionStockDeltaInTransaction(
        queryRunner.manager,
        showtime.room.cinemaId,
        oldConcessions,
        concessionItems,
      );

      // Tính lại giảm giá voucher trên tổng mới (bao gồm cả combo đổi điểm)
      let promotionDiscount = 0;
      if (promotion) {
        // Bớt bắp nước có thể làm đơn tụt dưới mức tối thiểu của mã
        assertPromotionMinOrder(promotion, ticketTotal + newConcessionTotal);
        promotionDiscount = calculatePromotionDiscount(
          promotion,
          ticketTotal + newConcessionTotal,
        );
      }

      // Kiểm tra và cập nhật delta điểm tích lũy an toàn với lock pessimistic_write trên User
      let pointsUsed = 0;
      let pointsDiscountAmount = 0;
      let updatedUserPoints = 0;

      if (
        !booking.userId &&
        (redeemProduct || (dto.pointsToUse && dto.pointsToUse > 0))
      ) {
        throw new CustomException(
          HttpStatus.BAD_REQUEST,
          'USER_REQUIRED',
          'Phải cung cấp tài khoản khách hàng để sử dụng điểm tích lũy',
        );
      }

      if (booking.userId) {
        const lockedUser = await queryRunner.manager.findOne(User, {
          where: { id: booking.userId },
          lock: { mode: 'pessimistic_write' },
        });
        if (!lockedUser) {
          throw new CustomException(
            HttpStatus.NOT_FOUND,
            'USER_NOT_FOUND',
            'Không tìm thấy tài khoản khách hàng',
          );
        }

        const availablePoints =
          lockedUser.loyaltyPoints + (booking.pointsUsed || 0);

        const subTotal = ticketTotal + newConcessionTotal;
        const payable = subTotal - promotionDiscount;
        if (redeemProduct) {
          const redeemed = this.resolvePointsDiscount(
            subTotal,
            payable,
            Math.ceil(redeemProduct.price / LOYALTY_POINT_VALUE),
          );
          if (availablePoints < redeemed.pointsUsed) {
            throw new CustomException(
              HttpStatus.BAD_REQUEST,
              'INSUFFICIENT_POINTS',
              `Không đủ điểm để đổi "${redeemProduct.name}"`,
            );
          }
          ({ pointsUsed, pointsDiscountAmount } = redeemed);
        } else if (dto.pointsToUse && dto.pointsToUse > 0) {
          if (availablePoints < dto.pointsToUse) {
            throw new CustomException(
              HttpStatus.BAD_REQUEST,
              'INSUFFICIENT_POINTS',
              'Không đủ điểm tích lũy',
            );
          }
          ({ pointsUsed, pointsDiscountAmount } = this.resolvePointsDiscount(
            subTotal,
            payable,
            dto.pointsToUse,
          ));
        }

        const pointsDelta = pointsUsed - (booking.pointsUsed || 0);
        if (pointsDelta > 0) {
          const deductRes = await queryRunner.manager
            .createQueryBuilder()
            .update(User)
            .set({ loyaltyPoints: () => '"loyaltyPoints" - :delta' })
            .where('id = :userId AND "loyaltyPoints" >= :delta', {
              userId: lockedUser.id,
              delta: pointsDelta,
            })
            .execute();
          if (deductRes.affected !== 1) {
            throw new CustomException(
              HttpStatus.BAD_REQUEST,
              'INSUFFICIENT_POINTS',
              'Không đủ điểm tích lũy',
            );
          }
        } else if (pointsDelta < 0) {
          await queryRunner.manager
            .createQueryBuilder()
            .update(User)
            .set({ loyaltyPoints: () => '"loyaltyPoints" + :refund' })
            .where('id = :userId', {
              userId: lockedUser.id,
              refund: Math.abs(pointsDelta),
            })
            .execute();
        }

        updatedUserPoints = availablePoints - pointsUsed;
      }

      const totalDiscountAmount = promotionDiscount + pointsDiscountAmount;
      const newTotalAmount = Math.max(
        ticketTotal + newConcessionTotal - totalDiscountAmount,
        0,
      );

      await queryRunner.manager.delete(BookingConcession, {
        bookingId: booking.id,
      });
      if (concessionItems.length > 0) {
        const newBookingConcessions = concessionItems.map((item) =>
          queryRunner.manager.create(BookingConcession, {
            bookingId: booking.id,
            productId: item.productId,
            quantity: item.quantity,
            unitPrice: item.unitPrice,
            subtotal: item.subtotal,
          }),
        );
        await queryRunner.manager.save(
          BookingConcession,
          newBookingConcessions,
        );
      }

      await queryRunner.manager.update(Booking, booking.id, {
        totalAmount: newTotalAmount,
        discountAmount: totalDiscountAmount,
        pointsUsed,
      });

      await queryRunner.commitTransaction();

      notifyUserId = booking.userId ?? null;
      resultPayload = {
        ticketTotal,
        concessionTotal: newConcessionTotal,
        promotionDiscount,
        pointsDiscountAmount,
        comboRedeemAmount: redeemProduct ? pointsDiscountAmount : 0,
        totalDiscountAmount,
        pointsUsed,
        totalAmount: newTotalAmount,
        estimatedPointsEarned: Math.floor(newTotalAmount * LOYALTY_EARN_RATE),
        loyaltyPoints: updatedUserPoints,
      };
    } catch (error) {
      await queryRunner.rollbackTransaction();
      if (error instanceof CustomException) {
        throw error;
      }
      this.logger.error(
        `Cập nhật bắp nước cho đơn #${bookingId} thất bại`,
        error instanceof Error ? error.stack : undefined,
      );
      throw new CustomException(
        HttpStatus.INTERNAL_SERVER_ERROR,
        'BOOKING_UPDATE_FAILED',
        'Cập nhật bắp nước thất bại',
      );
    } finally {
      await queryRunner.release();
    }

    if (notifyUserId) {
      this.eventEmitter.emit('notification.create', {
        userId: notifyUserId,
        subject: 'Cập nhật dịch vụ thành công',
        content:
          'Đơn đặt vé của bạn đã được cập nhật thông tin bắp nước thành công.',
        type: ENotificationType.SYSTEM,
        link: '/booking-history',
      });
    }

    return new ApiResponse(
      true,
      'Cập nhật bắp nước thành công',
      resultPayload!,
    );
  }

  // ─── STAFF POS WRAPPERS ───────────────────────────────────────────────

  async staffHoldSeats(
    staff: IAuthenticatedUser,
    dto: HoldSeatsDto,
  ): Promise<ApiResponse<IHoldSeatsResponse>> {
    await this.assertStaffShowtime(staff, dto.showtimeId);
    return this.holdSeats(staff.id, dto, true);
  }

  /** Xem trước tổng tiền của đơn tại quầy, cùng cách tính với lúc tạo đơn. */
  async staffQuoteBooking(
    staff: IAuthenticatedUser,
    dto: CreateBookingDto,
  ): Promise<ApiResponse<IBookingQuote>> {
    await this.assertStaffShowtime(staff, dto.showtimeId);
    const customerId = await this.checkCounterCustomer(dto);
    return this.calculateQuote(staff.id, customerId, dto, true);
  }

  async staffCreateBooking(
    staff: IAuthenticatedUser,
    dto: CreateBookingDto,
  ): Promise<ApiResponse<Booking>> {
    await this.assertStaffShowtime(staff, dto.showtimeId);
    const customerId = await this.checkCounterCustomer(dto);
    return this.createBooking(customerId, dto, staff.id);
  }

  /**
   * Khách gắn vào đơn tại quầy phải là tài khoản khách đang hoạt động.
   *
   * @returns null với khách vãng lai
   * @throws CustomException (400) Khi khách vãng lai dùng mã ưu đãi hoặc điểm
   */
  private async checkCounterCustomer(
    dto: CreateBookingDto,
  ): Promise<number | null> {
    if (!dto.customerId) {
      if (
        dto.promotionCode?.trim() ||
        dto.pointsToUse ||
        dto.redeemConcessionId
      ) {
        throw new CustomException(
          HttpStatus.BAD_REQUEST,
          'USER_REQUIRED',
          'Hãy chọn tài khoản khách hàng để dùng mã ưu đãi và điểm',
        );
      }
      return null;
    }
    // SECURITY: nhân viên không được gắn tài khoản nội bộ vào đơn để tự tích điểm
    const isCustomer = await this.userRepository.exists({
      where: {
        id: dto.customerId,
        role: EUserRole.CUSTOMER,
        status: EUserStatus.ACTIVE,
      },
    });
    if (!isCustomer) {
      throw new CustomException(
        HttpStatus.NOT_FOUND,
        'USER_NOT_FOUND',
        'Không tìm thấy tài khoản khách hàng đang hoạt động',
      );
    }
    return dto.customerId;
  }

  /** SECURITY: nhân viên chỉ bán vé cho suất chiếu của rạp mình. */
  private async assertStaffShowtime(
    staff: IAuthenticatedUser,
    showtimeId: number,
  ): Promise<void> {
    const showtime = await this.showtimeRepository.findOne({
      where: { id: showtimeId },
      relations: ['room'],
    });
    if (!showtime) {
      throw new CustomException(
        HttpStatus.NOT_FOUND,
        'SHOWTIME_NOT_FOUND',
        'Không tìm thấy suất chiếu',
      );
    }
    assertCinemaScope(staff, showtime.room?.cinemaId);
  }

  // ─── PRIVATE HELPERS ──────────────────────────────────────────────────

  /** @param isCounter Bán tại quầy, được trễ COUNTER_LATE_SALE_MINUTES phút so với giờ chiếu */
  private async validateBookableShowtime(
    showtimeId: number,
    isCounter: boolean,
  ): Promise<Showtime> {
    const showtime = await this.showtimeRepository.findOne({
      where: { id: showtimeId },
      relations: ['room', 'room.cinema', 'movie'],
    });
    if (!showtime) {
      throw new CustomException(
        HttpStatus.NOT_FOUND,
        'SHOWTIME_NOT_FOUND',
        'Không tìm thấy suất chiếu',
      );
    }

    if (
      showtime.status === EShowtimeStatus.COMPLETED ||
      showtime.status === EShowtimeStatus.CANCELLED
    ) {
      throw new CustomException(
        HttpStatus.BAD_REQUEST,
        'SHOWTIME_NOT_BOOKABLE',
        'Suất chiếu này đã kết thúc hoặc bị hủy, không thể đặt vé',
      );
    }

    const lateMinutes = isCounter ? COUNTER_LATE_SALE_MINUTES : 0;
    const saleEndsAt =
      new Date(showtime.publicStartTime).getTime() + lateMinutes * 60 * 1000;
    if (saleEndsAt <= Date.now()) {
      throw new CustomException(
        HttpStatus.BAD_REQUEST,
        'SHOWTIME_ALREADY_STARTED',
        isCounter
          ? `Suất chiếu đã bắt đầu quá ${COUNTER_LATE_SALE_MINUTES} phút, quầy không bán thêm vé`
          : 'Suất chiếu đã bắt đầu, không thể tiếp tục đặt vé',
      );
    }

    if (showtime.movie?.status === EMovieStatus.STOPPED) {
      throw new CustomException(
        HttpStatus.BAD_REQUEST,
        'MOVIE_STOPPED',
        'Phim đã ngừng chiếu nên không thể đặt vé',
      );
    }

    // Phòng hoặc rạp đang bảo trì/ngừng hoạt động thì không bán vé dù suất còn mở
    const { room } = showtime;
    if (
      room &&
      (room.status !== ERoomStatus.ACTIVE ||
        (room.cinema && room.cinema.status !== ECinemaStatus.ACTIVE))
    ) {
      throw new CustomException(
        HttpStatus.BAD_REQUEST,
        'VENUE_UNAVAILABLE',
        'Rạp hoặc phòng chiếu đang tạm ngừng hoạt động, vui lòng chọn suất khác',
      );
    }

    return showtime;
  }

  private async validateSeatsInRoom(
    seatIds: number[],
    roomId: number,
  ): Promise<Seat[]> {
    const seats = await this.seatRepository.find({
      where: { id: In(seatIds) },
      relations: ['room'],
    });

    if (seats.length !== seatIds.length) {
      throw new CustomException(
        HttpStatus.BAD_REQUEST,
        'INVALID_SEAT',
        'Danh sách ghế chứa ghế không tồn tại',
      );
    }

    const wrongRoomSeats = seats.filter((seat) => seat.roomId !== roomId);
    if (wrongRoomSeats.length > 0) {
      throw new CustomException(
        HttpStatus.BAD_REQUEST,
        'SEAT_ROOM_MISMATCH',
        'Ghế được chọn không thuộc phòng chiếu của suất chiếu này',
      );
    }

    const maintenanceSeats = seats.filter(
      (seat) => seat.status === ESeatStatus.MAINTENANCE,
    );
    if (maintenanceSeats.length > 0) {
      const seatLabels = maintenanceSeats.map(
        (s) => s.label || `${s.row}${s.number}`,
      );
      throw new CustomException(
        HttpStatus.BAD_REQUEST,
        'SEAT_UNDER_MAINTENANCE',
        `Ghế ${seatLabels.join(', ')} đang bảo trì, không thể đặt`,
      );
    }

    return seats;
  }

  /**
   * Khóa dòng khách hàng rồi kiểm tra đơn online đang chờ, để hai yêu cầu song song không cùng tạo đơn.
   *
   * @throws CustomException (409) Khi khách còn một đơn chưa trả tiền và chưa hết hạn
   */
  /** Mã ưu đãi và điểm chỉ dành cho tài khoản, chặn ở máy chủ vì giao diện có thể bị sửa. */
  private assertNoGuestDiscount(dto: CreateBookingDto): void {
    if (
      dto.promotionCode?.trim() ||
      dto.pointsToUse ||
      dto.redeemConcessionId
    ) {
      throw new CustomException(
        HttpStatus.FORBIDDEN,
        'GUEST_DISCOUNT_NOT_ALLOWED',
        'Hãy đăng nhập để dùng mã ưu đãi và điểm tích lũy',
      );
    }
  }

  /**
   * Kiểm tra thông tin người mua không có tài khoản.
   *
   * @throws CustomException (400) Khi thiếu thông tin hoặc chưa xác nhận độ tuổi
   * @throws CustomException (409) Khi email đã có tài khoản, người mua phải đăng nhập
   */
  private async checkGuestInfo(
    guest: GuestInfoDto | undefined,
    movie: Movie,
  ): Promise<GuestInfoDto> {
    if (!guest) {
      throw new CustomException(
        HttpStatus.BAD_REQUEST,
        'GUEST_INFO_REQUIRED',
        'Vui lòng nhập thông tin nhận vé',
      );
    }
    if (movie.ageRating !== EAgeRating.P && !guest.isAgeConfirmed) {
      throw new CustomException(
        HttpStatus.BAD_REQUEST,
        'AGE_CONFIRMATION_REQUIRED',
        'Vui lòng xác nhận độ tuổi của người xem',
      );
    }
    const hasAccount = await this.userRepository.exists({
      where: { email: guest.email },
    });
    if (hasAccount) {
      throw new CustomException(
        HttpStatus.CONFLICT,
        'ACCOUNT_EXISTS',
        'Email này đã có tài khoản. Hãy đăng nhập để tiếp tục, ghế của bạn vẫn được giữ',
      );
    }
    return guest;
  }

  /** Khách không tài khoản cũng chỉ có một đơn chờ; đổi trình duyệt vẫn bị nhận ra qua email hoặc số điện thoại. */
  private async assertNoGuestPendingOrder(
    manager: EntityManager,
    guestSessionId: string,
    buyer: GuestInfoDto,
  ): Promise<void> {
    // Khóa theo thứ tự cố định để hai đơn gửi cùng lúc phải xếp hàng mà không khóa chéo nhau
    for (const key of [buyer.email, buyer.phone, guestSessionId].sort()) {
      await manager.query('SELECT pg_advisory_xact_lock(hashtext($1))', [key]);
    }
    const pending = {
      source: EBookingSource.ONLINE,
      status: EBookingStatus.PENDING,
      expiredAt: MoreThan(new Date()),
    };
    const pendingOrder = await manager.findOne(Booking, {
      where: [
        { ...pending, guestSessionId },
        { ...pending, guestEmail: buyer.email },
        { ...pending, guestPhone: buyer.phone },
      ],
    });
    if (pendingOrder) {
      throw new CustomException(
        HttpStatus.CONFLICT,
        'PENDING_BOOKING_EXISTS',
        'Bạn còn một đơn đang chờ thanh toán. Hãy thanh toán, hủy đơn đó hoặc đợi đơn hết hạn rồi đặt lại',
      );
    }
  }

  private async assertNoPendingOrder(
    manager: EntityManager,
    userId: number,
  ): Promise<void> {
    await manager.findOne(User, {
      where: { id: userId },
      lock: { mode: 'pessimistic_write' },
    });
    const pendingOrder = await manager.findOne(Booking, {
      where: {
        userId,
        source: EBookingSource.ONLINE,
        status: EBookingStatus.PENDING,
        expiredAt: MoreThan(new Date()),
      },
    });
    if (pendingOrder) {
      throw new CustomException(
        HttpStatus.CONFLICT,
        'PENDING_BOOKING_EXISTS',
        `Bạn còn đơn ${pendingOrder.bookingCode} đang chờ thanh toán. Hãy thanh toán hoặc hủy đơn đó trước khi đặt đơn mới`,
      );
    }
  }

  /** Cộng giá đã chốt của từng ghế; đơn tạo trước khi có cột giá thì đọc giá gốc hiện tại. */
  private async sumLockedTicketPrices(
    seatHolds: SeatHold[],
    showtime: Showtime,
  ): Promise<number> {
    const unpriced = seatHolds.find((hold) => hold.price === null);
    const basePrice = unpriced
      ? findBasePrice(await this.pricingService.loadRules(), {
          roomType: unpriced.seat.room.roomType,
          format: showtime.format,
          startTime: new Date(showtime.publicStartTime),
        })
      : null;
    return seatHolds.reduce((sum, hold) => {
      const price = hold.price ?? basePrice?.price;
      if (price === undefined) {
        throw new CustomException(
          HttpStatus.BAD_REQUEST,
          'TICKET_PRICE_NOT_FOUND',
          'Chưa cấu hình giá vé cho loại phòng và ngày chiếu này',
        );
      }
      return sum + price;
    }, 0);
  }

  /**
   * Nạp giá bắp nước từ database và kiểm tra sơ bộ kho của rạp.
   *
   * @param cinemaId Rạp cần kiểm tra kho; null khi đơn đã giữ sẵn một phần hàng nên chỉ xét phần chênh lệch sau
   */
  private async prepareConcessionItems(
    concessions: ConcessionItemDto[],
    cinemaId: number | null,
  ): Promise<{
    concessionItems: IComputedConcessionItem[];
    concessionTotal: number;
  }> {
    if (concessions.length === 0) {
      return { concessionItems: [], concessionTotal: 0 };
    }

    const quantityByProduct = new Map<number, number>();
    for (const item of concessions) {
      quantityByProduct.set(
        item.productId,
        (quantityByProduct.get(item.productId) ?? 0) + item.quantity,
      );
    }

    const productIds = [...quantityByProduct.keys()];
    const [products, stocks] = await Promise.all([
      this.concessionProductRepository.find({
        where: { id: In(productIds), isActive: true },
      }),
      cinemaId === null
        ? Promise.resolve<ConcessionStock[]>([])
        : this.concessionStockRepository.find({
            where: { cinemaId, productId: In(productIds) },
          }),
    ]);
    const stockByProduct = new Map<number, number>(
      stocks.map((stock) => [stock.productId, stock.quantity]),
    );
    const productMap = new Map<number, ConcessionProduct>(
      products.map((p) => [p.id, p]),
    );

    const concessionItems: IComputedConcessionItem[] = [];
    let concessionTotal = 0;

    for (const [productId, quantity] of quantityByProduct.entries()) {
      const product = productMap.get(productId);
      if (!product) {
        throw new CustomException(
          HttpStatus.BAD_REQUEST,
          'PRODUCT_NOT_FOUND',
          `Sản phẩm #${productId} không tồn tại hoặc đã ngừng kinh doanh`,
        );
      }

      const stock = stockByProduct.get(productId) ?? 0;
      if (cinemaId !== null && stock < quantity) {
        throw new CustomException(
          HttpStatus.BAD_REQUEST,
          'INSUFFICIENT_CONCESSION_STOCK',
          `Sản phẩm "${product.name}" chỉ còn ${stock} trong kho`,
        );
      }

      const subtotal = product.price * quantity;
      concessionTotal += subtotal;
      concessionItems.push({
        productId,
        productName: product.name,
        quantity,
        unitPrice: product.price,
        subtotal,
      });
    }

    return { concessionItems, concessionTotal };
  }

  private async applyPromotionInTransaction(
    manager: EntityManager,
    code: string,
    showtime: Showtime,
    subtotal: number,
    now: Date,
    userId?: number | null,
    isPreview = false,
  ): Promise<{ promotionId: number; discountAmount: number }> {
    const promotion = await manager.findOne(Promotion, {
      where: { code },
    });

    if (!promotion || !promotion.isActive) {
      throw new CustomException(
        HttpStatus.BAD_REQUEST,
        'PROMOTION_INVALID',
        'Mã khuyến mãi không tồn tại hoặc đã ngừng áp dụng',
      );
    }

    // So sánh ngày hiệu lực theo giờ Việt Nam: bắt đầu từ 00:00:00 và hết hạn vào cuối 23:59:59.999 ngày endDate
    const startBound = this.parseDateStartVN(promotion.startDate);
    const endBound = this.parseDateEndVN(promotion.endDate);
    if (now < startBound || now > endBound) {
      throw new CustomException(
        HttpStatus.BAD_REQUEST,
        'PROMOTION_EXPIRED',
        'Mã khuyến mãi chưa đến thời gian áp dụng hoặc đã hết hạn',
      );
    }

    if (promotion.movieId && promotion.movieId !== showtime.movieId) {
      throw new CustomException(
        HttpStatus.BAD_REQUEST,
        'PROMOTION_MOVIE_MISMATCH',
        'Mã khuyến mãi không áp dụng cho bộ phim này',
      );
    }

    assertPromotionFitsShowtime(promotion, {
      startTime: new Date(showtime.publicStartTime),
      cinemaId: showtime.room.cinemaId,
    });
    assertPromotionMinOrder(promotion, subtotal);

    let hasUsageLeft =
      promotion.maxUsage === null || promotion.usedCount < promotion.maxUsage;
    if (!isPreview) {
      // Tăng usedCount nguyên tử kèm điều kiện biên maxUsage chống race condition vượt hạn mức
      const updateRes = await manager
        .createQueryBuilder()
        .update(Promotion)
        .set({ usedCount: () => '"usedCount" + 1' })
        .where(
          'id = :id AND "isActive" = true AND ("maxUsage" IS NULL OR "usedCount" < "maxUsage")',
          { id: promotion.id },
        )
        .execute();
      hasUsageLeft = updateRes.affected === 1;
    }

    if (!hasUsageLeft) {
      throw new CustomException(
        HttpStatus.BAD_REQUEST,
        'PROMOTION_EXHAUSTED',
        'Mã khuyến mãi đã hết lượt sử dụng',
      );
    }

    // Đếm sau lệnh UPDATE ở trên: dòng mã đang bị khóa nên hai đơn song song không cùng lọt qua.
    // Đơn đã hủy/hết hạn không tính, khách được dùng lại mã.
    if (userId) {
      const usedByCustomer = await manager.count(Booking, {
        where: {
          userId,
          promotionId: promotion.id,
          status: In([EBookingStatus.PENDING, EBookingStatus.PAID]),
        },
      });
      if (usedByCustomer > 0) {
        throw new CustomException(
          HttpStatus.BAD_REQUEST,
          'PROMOTION_ALREADY_USED',
          'Bạn đã sử dụng mã khuyến mãi này',
        );
      }
    }

    return {
      promotionId: promotion.id,
      discountAmount: calculatePromotionDiscount(promotion, subtotal),
    };
  }

  private async deductConcessionStocksInTransaction(
    manager: EntityManager,
    cinemaId: number,
    items: IComputedConcessionItem[],
    isPreview: boolean,
  ): Promise<void> {
    if (items.length === 0) {
      return;
    }

    // Sắp xếp theo productId tăng dần để cố định thứ tự khóa hàng, ngăn deadlock giữa 2 giao dịch song song
    const sortedItems = [...items].sort((a, b) => a.productId - b.productId);

    for (const item of sortedItems) {
      const hasStock = isPreview
        ? await manager.exists(ConcessionStock, {
            where: {
              cinemaId,
              productId: item.productId,
              quantity: MoreThanOrEqual(item.quantity),
            },
          })
        : await takeStock(manager, cinemaId, item);

      if (!hasStock) {
        throw new CustomException(
          HttpStatus.BAD_REQUEST,
          'INSUFFICIENT_CONCESSION_STOCK',
          `Sản phẩm "${item.productName}" không đủ số lượng trong kho`,
        );
      }
    }
  }

  private async applyConcessionStockDeltaInTransaction(
    manager: EntityManager,
    cinemaId: number,
    oldItems: BookingConcession[],
    newItems: IComputedConcessionItem[],
  ): Promise<void> {
    const deltaByProduct = new Map<number, { delta: number; name: string }>();

    for (const oldItem of oldItems) {
      const current = deltaByProduct.get(oldItem.productId) ?? {
        delta: 0,
        name: `#${oldItem.productId}`,
      };
      current.delta -= oldItem.quantity;
      deltaByProduct.set(oldItem.productId, current);
    }

    for (const newItem of newItems) {
      const current = deltaByProduct.get(newItem.productId) ?? {
        delta: 0,
        name: newItem.productName,
      };
      current.delta += newItem.quantity;
      current.name = newItem.productName;
      deltaByProduct.set(newItem.productId, current);
    }

    const sortedProductIds = [...deltaByProduct.keys()].sort((a, b) => a - b);
    for (const productId of sortedProductIds) {
      const entry = deltaByProduct.get(productId)!;
      if (entry.delta > 0) {
        const hasStock = await takeStock(manager, cinemaId, {
          productId,
          quantity: entry.delta,
        });
        if (!hasStock) {
          throw new CustomException(
            HttpStatus.BAD_REQUEST,
            'INSUFFICIENT_CONCESSION_STOCK',
            `Sản phẩm "${entry.name}" không đủ số lượng trong kho`,
          );
        }
      } else if (entry.delta < 0) {
        await returnStock(manager, cinemaId, [
          { productId, quantity: -entry.delta },
        ]);
      }
    }
  }

  /**
   * Quy điểm thành tiền giảm, không vượt trần LOYALTY_MAX_DISCOUNT_RATE của đơn
   * và không vượt số tiền còn phải trả.
   *
   * @param subtotal Tổng vé và bắp nước trước ưu đãi
   * @param payable Số tiền còn lại sau mã ưu đãi
   * @param requestedPoints Số điểm khách muốn dùng
   * @returns Số điểm thực trừ và số tiền được giảm
   */
  private resolvePointsDiscount(
    subtotal: number,
    payable: number,
    requestedPoints: number,
  ): { pointsUsed: number; pointsDiscountAmount: number } {
    const maxDiscount = Math.min(
      Math.floor(subtotal * LOYALTY_MAX_DISCOUNT_RATE),
      payable,
    );
    const discount = Math.min(
      Math.floor(requestedPoints * LOYALTY_POINT_VALUE),
      maxDiscount,
    );
    const pointsUsed = Math.ceil(discount / LOYALTY_POINT_VALUE);
    return {
      pointsUsed,
      pointsDiscountAmount: Math.floor(pointsUsed * LOYALTY_POINT_VALUE),
    };
  }

  private async deductLoyaltyPointsInTransaction(
    manager: EntityManager,
    userId: number,
    subtotal: number,
    payable: number,
    redeemProduct: ConcessionProduct | null,
    requestedPoints: number,
    isPreview: boolean,
  ): Promise<{ pointsUsed: number; pointsDiscountAmount: number }> {
    const lockedUser = await manager.findOne(User, {
      where: { id: userId },
      ...(!isPreview && { lock: { mode: 'pessimistic_write' } }),
    });

    if (!lockedUser) {
      throw new CustomException(
        HttpStatus.NOT_FOUND,
        'USER_NOT_FOUND',
        'Không tìm thấy tài khoản khách hàng',
      );
    }

    let pointsUsed = 0;
    let pointsDiscountAmount = 0;

    if (redeemProduct) {
      // Đổi bắp nước cũng chịu trần giảm giá; phần vượt trần khách trả bằng tiền
      const redeemed = this.resolvePointsDiscount(
        subtotal,
        payable,
        Math.ceil(redeemProduct.price / LOYALTY_POINT_VALUE),
      );
      if (lockedUser.loyaltyPoints < redeemed.pointsUsed) {
        throw new CustomException(
          HttpStatus.BAD_REQUEST,
          'INSUFFICIENT_POINTS',
          `Không đủ điểm để đổi "${redeemProduct.name}". Cần ${redeemed.pointsUsed.toLocaleString('vi-VN')} điểm, bạn có ${lockedUser.loyaltyPoints.toLocaleString('vi-VN')} điểm.`,
        );
      }
      ({ pointsUsed, pointsDiscountAmount } = redeemed);
    } else if (requestedPoints > 0) {
      if (lockedUser.loyaltyPoints < requestedPoints) {
        throw new CustomException(
          HttpStatus.BAD_REQUEST,
          'INSUFFICIENT_POINTS',
          `Không đủ điểm. Bạn có ${lockedUser.loyaltyPoints.toLocaleString('vi-VN')} điểm, yêu cầu ${requestedPoints.toLocaleString('vi-VN')} điểm.`,
        );
      }
      ({ pointsUsed, pointsDiscountAmount } = this.resolvePointsDiscount(
        subtotal,
        payable,
        requestedPoints,
      ));
    }

    if (pointsUsed > 0 && !isPreview) {
      const updateRes = await manager
        .createQueryBuilder()
        .update(User)
        .set({ loyaltyPoints: () => '"loyaltyPoints" - :pointsUsed' })
        .where('id = :userId AND "loyaltyPoints" >= :pointsUsed', {
          userId,
          pointsUsed,
        })
        .execute();

      if (updateRes.affected !== 1) {
        throw new CustomException(
          HttpStatus.BAD_REQUEST,
          'INSUFFICIENT_POINTS',
          'Không đủ điểm tích lũy để hoàn tất giao dịch',
        );
      }
    }

    return { pointsUsed, pointsDiscountAmount };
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

  /** Tên ghế theo thứ tự hàng rồi số, ví dụ "A2, A10". */
  private formatSeatLabels(seats: Seat[]): string {
    return [...seats]
      .sort((a, b) => a.row.localeCompare(b.row) || a.number - b.number)
      .map((seat) => seat.label || `${seat.row}${seat.number}`)
      .join(', ');
  }

  private generateBookingCode(): string {
    const timestamp = Date.now().toString(36).toUpperCase();
    const randomPart = randomBytes(3).toString('hex').toUpperCase();
    return `BK-${timestamp}-${randomPart}`;
  }

  private async broadcastSeatUpdate(showtimeId: number): Promise<void> {
    if (!this.seatGateway) return;

    const heldSeatIds = await this.redisService.getHeldSeatIds(showtimeId);
    const confirmedHolds = await this.seatHoldRepository.find({
      where: { showtimeId, status: ESeatHoldStatus.CONFIRMED },
      select: ['seatId'],
    });
    const bookedSeatIds = confirmedHolds.map((h) => h.seatId);
    this.seatGateway.emitSeatUpdate(showtimeId, heldSeatIds, bookedSeatIds);
  }
}
