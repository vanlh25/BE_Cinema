import { HttpStatus, Injectable } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { addMinutes } from 'date-fns';
import {
  DataSource,
  EntityManager,
  Repository,
  QueryFailedError,
} from 'typeorm';
import { ApiResponse } from '../../core/dto/ApiResponse.dto';
import { CustomException } from '../../core/exceptions/custom.exception';
import { Booking } from '../booking/entities/booking.entity';
import { ESeatHoldStatus } from '../booking/enums/booking.enum';
import { Cinema } from '../cinema/entities/cinema.entity';
import { Room } from '../cinema/entities/room.entity';
import {
  ECinemaStatus,
  ERoomStatus,
  ERoomType,
  ESeatStatus,
  ESeatType,
} from '../cinema/enums/cinema.enum';
import { HOME_CACHE_KEY } from '../home/home.service';
import { Movie } from '../movie/entities/movie.entity';
import { EMovieFormat, EMovieStatus } from '../movie/enums/movie.enum';
import { recordScheduleChange } from '../payment/utils/record-schedule-change';
import { RedisService } from '../redis/redis.service';
import { Ticket } from '../ticket/entities/ticket.entity';
import { resolveSeatCell, resolveSeatType } from '../cinema/utils/seat-layout';
import { ISeatTypePrice, PricingService } from '../pricing/pricing.service';
import { canSellChildTicket } from '../pricing/utils/seat-price';
import {
  BulkCreateShowtimeDto,
  CreateShowtimeDto,
  GetCinemaShowtimesQueryDto,
  GetShowtimesQueryDto,
  UpdateShowtimeDto,
} from './dto/showtime.dto';
import { Showtime } from './entities/showtime.entity';
import {
  ELanguageVersion,
  EShowtimeStatus,
} from './enums/EShowTimeStatus.enum';
import {
  ScheduledShowtime,
  ShowtimeAvailabilityService,
} from './showtime-availability.service';
import { ShowtimeImpactService } from './showtime-impact.service';
import { toDateOnly, vietnamToday } from './utils/vietnam-day';

export interface IBulkCreateShowtimeResponse {
  successCount: number;
  failedCount: number;
  createdShowtimes: Showtime[];
  failedSlots: Array<{ date: string; reason: string }>;
}

export interface IShowtimeSeatView {
  seatId: number;
  row: string;
  column: number;
  status: 'available' | 'booked' | 'selected';
  isCouple: boolean;
  isMaintenance: boolean;
  seatType: ESeatType;
  // Ô trên lưới sơ đồ, ô trống là lối đi
  gridRow: number;
  gridColumn: number;
}

export interface IShowtimeDetailResponse {
  id: number;
  movieId: number;
  roomId: number;
  publicStartTime: Date;
  movieStartTime: Date;
  movieEndTime: Date;
  roomReleaseTime: Date;
  preShowMinutes: number;
  postMovieBufferMinutes: number;
  format: EMovieFormat;
  status: EShowtimeStatus;
  isEarlyScreening: boolean;
  languageVersion: ELanguageVersion;
  createdAt: Date;
  updatedAt: Date;
  movie: Movie;
  room: {
    id: number;
    cinemaId: number;
    name: string;
    totalSeats: number;
    status: ERoomStatus;
    roomType: 'standard' | 'vip' | 'imax' | 'couple';
    rows: number;
    columns: number;
    isCouple: boolean;
    createdAt: Date;
    updatedAt: Date;
    seats: IShowtimeSeatView[];
  };
  roomType: 'standard' | 'vip' | 'imax' | 'couple';
  rows: number;
  columns: number;
  seats: IShowtimeSeatView[];
  // Giá người lớn của ghế rẻ nhất, null khi chưa cài giá
  pricePerSeat: number | null;
  // Giá theo từng loại ghế và loại vé của suất này
  seatPrices: ISeatTypePrice[];
}

interface IRoomOccupiedSlot {
  startMs: number;
  endMs: number;
}

const DEFAULT_PRE_SHOW_MINUTES = 10;
const DEFAULT_POST_BUFFER_MINUTES = 15;
const MAX_BULK_CREATE_DAYS = 31;
const DEFAULT_SCHEDULE_WINDOW_DAYS = 14;
const VIETNAM_TIMEZONE = 'Asia/Ho_Chi_Minh';
const VIETNAM_OFFSET = '+07:00';
const VIETNAMESE_LANGUAGE = 'Tiếng Việt';

// Mã lỗi PostgreSQL khi vi phạm ràng buộc EXCLUDE
const PG_EXCLUSION_VIOLATION = '23P01';

@Injectable()
export class ShowtimeService {
  constructor(
    @InjectRepository(Showtime)
    private readonly showtimeRepository: Repository<Showtime>,
    @InjectRepository(Movie)
    private readonly movieRepository: Repository<Movie>,
    @InjectRepository(Room)
    private readonly roomRepository: Repository<Room>,
    @InjectRepository(Booking)
    private readonly bookingRepository: Repository<Booking>,
    @InjectRepository(Ticket)
    private readonly ticketRepository: Repository<Ticket>,
    @InjectDataSource()
    private readonly dataSource: DataSource,
    private readonly redisService: RedisService,
    private readonly eventEmitter: EventEmitter2,
    private readonly impactService: ShowtimeImpactService,
    private readonly availabilityService: ShowtimeAvailabilityService,
    private readonly pricingService: PricingService,
  ) {}

  private calculateTimeSlots(
    publicStartTime: Date,
    durationMinutes: number,
    preShowMinutes: number,
    postMovieBufferMinutes: number,
  ): { movieStartTime: Date; movieEndTime: Date; roomReleaseTime: Date } {
    const movieStartTime = addMinutes(publicStartTime, preShowMinutes);
    const movieEndTime = addMinutes(movieStartTime, durationMinutes);
    const roomReleaseTime = addMinutes(movieEndTime, postMovieBufferMinutes);
    return { movieStartTime, movieEndTime, roomReleaseTime };
  }

  private async checkConflict(
    roomId: number,
    publicStartTime: Date,
    roomReleaseTime: Date,
    excludeShowtimeId?: number,
  ): Promise<Showtime | null> {
    const qb = this.showtimeRepository
      .createQueryBuilder('showtime')
      .where('showtime.roomId = :roomId', { roomId })
      .andWhere('showtime.status != :cancelled', {
        cancelled: EShowtimeStatus.CANCELLED,
      })
      .andWhere(
        '(showtime.publicStartTime < :roomRelease AND showtime.roomReleaseTime > :publicStart)',
        {
          roomRelease: roomReleaseTime,
          publicStart: publicStartTime,
        },
      );

    if (excludeShowtimeId) {
      qb.andWhere('showtime.id != :excludeId', {
        excludeId: excludeShowtimeId,
      });
    }

    return qb.getOne();
  }

  async create(dto: CreateShowtimeDto): Promise<ApiResponse<Showtime>> {
    const [movie, room] = await Promise.all([
      this.movieRepository.findOne({ where: { id: dto.movieId } }),
      this.roomRepository.findOne({
        where: { id: dto.roomId },
        relations: ['cinema'],
      }),
    ]);

    if (!movie) {
      throw new CustomException(
        HttpStatus.NOT_FOUND,
        'MOVIE_NOT_FOUND',
        'Không tìm thấy phim',
      );
    }
    if (!room) {
      throw new CustomException(
        HttpStatus.NOT_FOUND,
        'ROOM_NOT_FOUND',
        'Không tìm thấy phòng chiếu',
      );
    }
    if (room.status !== ERoomStatus.ACTIVE) {
      throw new CustomException(
        HttpStatus.BAD_REQUEST,
        'ROOM_NOT_ACTIVE',
        'Phòng chiếu không ở trạng thái hoạt động',
      );
    }
    this.assertCinemaActive(room.cinema);
    this.assertFormatFitsRoom(dto.format, room.roomType);
    this.assertMovieCanReopen(movie, dto.isConfirmed);

    const preShow = dto.preShowMinutes ?? DEFAULT_PRE_SHOW_MINUTES;
    const postBuffer =
      dto.postMovieBufferMinutes ?? DEFAULT_POST_BUFFER_MINUTES;
    const publicStart = new Date(dto.publicStartTime);

    const isEarlyScreening = this.assertStartTimeAllowed(
      movie,
      publicStart,
      dto.isEarlyScreening,
    );
    this.assertWithinScreeningEndDate(movie, publicStart);

    const { movieStartTime, movieEndTime, roomReleaseTime } =
      this.calculateTimeSlots(
        publicStart,
        movie.durationMinutes,
        preShow,
        postBuffer,
      );

    const conflicting = await this.checkConflict(
      dto.roomId,
      publicStart,
      roomReleaseTime,
    );
    if (conflicting) {
      throw new CustomException(
        HttpStatus.CONFLICT,
        'SHOWTIME_CONFLICT',
        `Suất chiếu bị trùng với suất chiếu #${conflicting.id} trong cùng phòng`,
      );
    }

    const showtime = this.showtimeRepository.create({
      movieId: dto.movieId,
      roomId: dto.roomId,
      publicStartTime: publicStart,
      movieStartTime,
      movieEndTime,
      roomReleaseTime,
      format: dto.format,
      status: dto.status ?? EShowtimeStatus.SCHEDULED,
      preShowMinutes: preShow,
      postMovieBufferMinutes: postBuffer,
      isEarlyScreening,
      languageVersion: dto.languageVersion ?? this.defaultLanguage(movie),
    });

    const saved = await this.rejectOverlap(() =>
      this.dataSource.transaction(async (manager) => {
        const created = await manager.save(Showtime, showtime);
        await this.reopenMovie(manager, movie);
        return created;
      }),
    );
    await this.invalidateHomeCache();
    return new ApiResponse(true, 'Tạo suất chiếu thành công', saved);
  }

  /**
   * Tạo hàng loạt suất chiếu trong khoảng ngày (tối đa 31 ngày) mà không phát sinh N+1 query:
   * nạp 1 lần toàn bộ lịch hiện có của các phòng hợp lệ, kiểm tra xung đột in-memory và bulk save trong transaction.
   */
  async bulkCreate(
    dto: BulkCreateShowtimeDto,
  ): Promise<ApiResponse<IBulkCreateShowtimeResponse>> {
    // Bước 1: Kiểm tra phim và phạm vi ngày hợp lệ (giới hạn tối đa 31 ngày chống DoS)
    const movie = await this.movieRepository.findOne({
      where: { id: dto.movieId },
    });
    if (!movie) {
      throw new CustomException(
        HttpStatus.NOT_FOUND,
        'MOVIE_NOT_FOUND',
        'Không tìm thấy phim',
      );
    }

    const startDayStr = dto.startDate.slice(0, 10);
    const endDayStr = dto.endDate.slice(0, 10);
    const startUtc = new Date(`${startDayStr}T00:00:00.000Z`);
    const endUtc = new Date(`${endDayStr}T00:00:00.000Z`);

    if (endUtc < startUtc) {
      throw new CustomException(
        HttpStatus.BAD_REQUEST,
        'INVALID_DATE_RANGE',
        'Ngày kết thúc phải lớn hơn hoặc bằng ngày bắt đầu',
      );
    }

    const totalDays =
      Math.floor((endUtc.getTime() - startUtc.getTime()) / (24 * 3600 * 1000)) +
      1;
    if (totalDays > MAX_BULK_CREATE_DAYS) {
      throw new CustomException(
        HttpStatus.BAD_REQUEST,
        'DATE_RANGE_TOO_LARGE',
        `Chỉ được tạo lịch chiếu hàng loạt tối đa ${MAX_BULK_CREATE_DAYS} ngày mỗi lần`,
      );
    }

    this.assertMovieCanReopen(movie, dto.isConfirmed);

    // Bước 2: Lọc danh sách phòng hoạt động hỗ trợ đúng định dạng phim
    const rooms = await this.roomRepository.find({
      where: { cinemaId: dto.cinemaId, status: ERoomStatus.ACTIVE },
      relations: ['cinema'],
    });
    if (rooms.length === 0) {
      throw new CustomException(
        HttpStatus.BAD_REQUEST,
        'NO_ROOMS_AVAILABLE',
        'Rạp không có phòng chiếu nào đang hoạt động',
      );
    }

    this.assertCinemaActive(rooms[0].cinema);

    const validRooms = rooms.filter((room) =>
      this.isFormatFit(dto.format, room.roomType),
    );
    if (validRooms.length === 0) {
      throw new CustomException(
        HttpStatus.BAD_REQUEST,
        'NO_MATCHING_FORMAT_ROOM',
        'Không có phòng nào trong rạp hỗ trợ định dạng phim này',
      );
    }

    if (dto.primaryRoomId) {
      validRooms.sort((a, b) => {
        if (a.id === dto.primaryRoomId) return -1;
        if (b.id === dto.primaryRoomId) return 1;
        return 0;
      });
    }

    // Bước 3: Nạp gom toàn bộ suất chiếu không bị hủy của các phòng hợp lệ trong khung ngày bằng 1 query duy nhất
    const validRoomIds = validRooms.map((r) => r.id);
    const rangeStart = new Date(
      new Date(`${startDayStr}T00:00:00.000${VIETNAM_OFFSET}`).getTime() -
        24 * 3600 * 1000,
    );
    const rangeEnd = new Date(
      new Date(`${endDayStr}T23:59:59.999${VIETNAM_OFFSET}`).getTime() +
        24 * 3600 * 1000,
    );

    const existingShowtimes = await this.showtimeRepository
      .createQueryBuilder('showtime')
      .select([
        'showtime.roomId',
        'showtime.publicStartTime',
        'showtime.roomReleaseTime',
      ])
      .where('showtime.roomId IN (:...roomIds)', { roomIds: validRoomIds })
      .andWhere('showtime.status != :cancelled', {
        cancelled: EShowtimeStatus.CANCELLED,
      })
      .andWhere('showtime.publicStartTime <= :rangeEnd', { rangeEnd })
      .andWhere('showtime.roomReleaseTime >= :rangeStart', { rangeStart })
      .getMany();

    const occupiedByRoomId = new Map<number, IRoomOccupiedSlot[]>();
    for (const room of validRooms) {
      occupiedByRoomId.set(room.id, []);
    }
    for (const st of existingShowtimes) {
      occupiedByRoomId.get(st.roomId)?.push({
        startMs: new Date(st.publicStartTime).getTime(),
        endMs: new Date(st.roomReleaseTime).getTime(),
      });
    }

    // Bước 4: Quét các ngày & khung giờ theo múi giờ Việt Nam, xếp phòng không trùng lịch ngay trên bộ nhớ
    const preShow = dto.preShowMinutes ?? DEFAULT_PRE_SHOW_MINUTES;
    const postBuffer =
      dto.postMovieBufferMinutes ?? DEFAULT_POST_BUFFER_MINUTES;
    const screeningEndLimit = movie.screeningEndDate
      ? this.parseDateEndVN(movie.screeningEndDate)
      : null;

    const releaseLimit = movie.releaseDate
      ? this.parseDateStartVN(movie.releaseDate)
      : null;
    const nowMs = Date.now();

    const toCreate: Showtime[] = [];
    const failedSlots: Array<{ date: string; reason: string }> = [];

    for (let dayOffset = 0; dayOffset < totalDays; dayOffset++) {
      const currentDate = new Date(
        startUtc.getTime() + dayOffset * 24 * 3600 * 1000,
      );
      const dayStr = currentDate.toISOString().slice(0, 10);

      for (const timeSlot of dto.timeSlots) {
        const publicStart = new Date(
          `${dayStr}T${timeSlot}:00.000${VIETNAM_OFFSET}`,
        );

        // Bỏ qua khung giờ đã trôi qua hoặc nằm trước ngày khởi chiếu
        if (publicStart.getTime() <= nowMs) {
          failedSlots.push({
            date: `${dayStr} ${timeSlot}`,
            reason: 'Giờ chiếu đã qua',
          });
          continue;
        }

        const isEarlyScreening = !!releaseLimit && publicStart < releaseLimit;
        if (isEarlyScreening && !dto.isEarlyScreening) {
          failedSlots.push({
            date: `${dayStr} ${timeSlot}`,
            reason: 'Trước ngày khởi chiếu, cần chọn "Chiếu sớm"',
          });
          continue;
        }

        if (screeningEndLimit && publicStart > screeningEndLimit) {
          failedSlots.push({
            date: `${dayStr} ${timeSlot}`,
            reason: 'Vượt quá ngày kết thúc chiếu của phim',
          });
          continue;
        }

        const { movieStartTime, movieEndTime, roomReleaseTime } =
          this.calculateTimeSlots(
            publicStart,
            movie.durationMinutes,
            preShow,
            postBuffer,
          );
        const startMs = publicStart.getTime();
        const endMs = roomReleaseTime.getTime();

        let selectedRoomId: number | null = null;
        for (const room of validRooms) {
          const slots = occupiedByRoomId.get(room.id) ?? [];
          const hasConflict = slots.some(
            (slot) => slot.startMs < endMs && slot.endMs > startMs,
          );
          if (!hasConflict) {
            selectedRoomId = room.id;
            slots.push({ startMs, endMs });
            break;
          }
        }

        if (selectedRoomId) {
          toCreate.push(
            this.showtimeRepository.create({
              movieId: dto.movieId,
              roomId: selectedRoomId,
              publicStartTime: publicStart,
              movieStartTime,
              movieEndTime,
              roomReleaseTime,
              format: dto.format,
              status: dto.status ?? EShowtimeStatus.SCHEDULED,
              preShowMinutes: preShow,
              postMovieBufferMinutes: postBuffer,
              isEarlyScreening,
              languageVersion:
                dto.languageVersion ?? this.defaultLanguage(movie),
            }),
          );
        } else {
          failedSlots.push({
            date: `${dayStr} ${timeSlot}`,
            reason: 'Tất cả các phòng hợp lệ đều kẹt lịch',
          });
        }
      }
    }

    // Bước 5: Lưu hàng loạt trong 1 transaction và xóa cache trang chủ
    const createdShowtimes =
      toCreate.length > 0
        ? await this.rejectOverlap(() =>
            this.dataSource.transaction(async (manager) => {
              const created = await manager.save(Showtime, toCreate, {
                chunk: 100,
              });
              await this.reopenMovie(manager, movie);
              return created;
            }),
          )
        : [];

    if (createdShowtimes.length > 0) {
      await this.invalidateHomeCache();
    }

    return new ApiResponse(true, 'Hoàn tất tạo hàng loạt lịch chiếu', {
      successCount: createdShowtimes.length,
      failedCount: failedSlots.length,
      createdShowtimes,
      failedSlots,
    });
  }

  async findAll(query: GetShowtimesQueryDto): Promise<ApiResponse<Showtime[]>> {
    const { page, pageSize, movieId, cinemaId, status, date } = query;
    const skip = (page - 1) * pageSize;

    const qb = this.showtimeRepository
      .createQueryBuilder('showtime')
      .leftJoinAndSelect('showtime.movie', 'movie')
      .leftJoinAndSelect('showtime.room', 'room')
      .leftJoinAndSelect('room.cinema', 'cinema')
      .orderBy('showtime.publicStartTime', 'ASC')
      .skip(skip)
      .take(pageSize);

    if (movieId) {
      qb.andWhere('showtime.movieId = :movieId', { movieId });
    }
    if (cinemaId) {
      qb.andWhere('room.cinemaId = :cinemaId', { cinemaId });
    }
    if (status) {
      qb.andWhere('showtime.status = :status', { status });
    }
    if (date) {
      const dayStart = this.parseDateStartVN(date);
      const dayEnd = this.parseDateEndVN(date);
      qb.andWhere('showtime.publicStartTime BETWEEN :dayStart AND :dayEnd', {
        dayStart,
        dayEnd,
      });
    }

    const [showtimes, totalItems] = await qb.getManyAndCount();
    const totalPages = Math.ceil(totalItems / pageSize);

    return new ApiResponse(
      true,
      'Lấy danh sách suất chiếu thành công',
      showtimes,
      { page, pageSize, totalItems, totalPages },
    );
  }

  /**
   * Lấy chi tiết suất chiếu và sơ đồ ghế đồng bộ theo trạng thái thực từ PostgreSQL + Redis
   * (bỏ qua SeatHold HOLDING đã quá hạn để không hiển thị ghế bị khóa ảo).
   */
  async findOne(id: number): Promise<ApiResponse<IShowtimeDetailResponse>> {
    const showtime = await this.showtimeRepository.findOne({
      where: { id },
      relations: ['movie', 'room', 'room.seats', 'seatHolds'],
    });

    if (!showtime) {
      throw new CustomException(
        HttpStatus.NOT_FOUND,
        'SHOWTIME_NOT_FOUND',
        'Không tìm thấy suất chiếu',
      );
    }
    if (!showtime.room) {
      throw new CustomException(
        HttpStatus.NOT_FOUND,
        'ROOM_NOT_FOUND',
        'Không tìm thấy phòng chiếu',
      );
    }

    const nowMs = Date.now();
    // Kết hợp danh sách ghế đang giữ trực tiếp từ Redis với bản ghi CONFIRMED/HOLDING còn hạn trong DB
    const redisHeldIds = new Set<number>(
      await this.redisService.getHeldSeatIds(id),
    );
    const holdStatusBySeatId = new Map<number, ESeatHoldStatus>();

    for (const hold of showtime.seatHolds ?? []) {
      if (hold.status === ESeatHoldStatus.CONFIRMED) {
        holdStatusBySeatId.set(hold.seatId, ESeatHoldStatus.CONFIRMED);
        continue;
      }

      if (
        hold.status === ESeatHoldStatus.HOLDING &&
        hold.expiredAt &&
        hold.expiredAt.getTime() > nowMs &&
        !holdStatusBySeatId.has(hold.seatId)
      ) {
        holdStatusBySeatId.set(hold.seatId, ESeatHoldStatus.HOLDING);
      }
    }

    for (const heldSeatId of redisHeldIds) {
      if (!holdStatusBySeatId.has(heldSeatId)) {
        holdStatusBySeatId.set(heldSeatId, ESeatHoldStatus.HOLDING);
      }
    }

    const seats: IShowtimeSeatView[] = (showtime.room.seats ?? [])
      .filter((seat) => !seat.removedAt)
      .sort((a, b) => a.row.localeCompare(b.row) || a.number - b.number)
      .map((seat) => ({
        seatId: seat.id,
        row: seat.row,
        column: seat.number,
        status: this.resolveShowtimeSeatStatus(
          seat.status,
          holdStatusBySeatId.get(seat.id),
        ),
        isCouple:
          resolveSeatType(seat, showtime.room.roomType) === ESeatType.COUPLE,
        seatType: resolveSeatType(seat, showtime.room.roomType),
        ...resolveSeatCell(seat, showtime.room.roomType),
        // Tách ghế bảo trì khỏi ghế bán: sự kiện realtime không chứa trạng thái vật lý.
        isMaintenance: seat.status === ESeatStatus.MAINTENANCE,
      }));

    const roomType = this.toClientRoomType(showtime.room.roomType);
    const seatPrices = this.pricingService.listSeatPrices(
      await this.pricingService.loadRules(),
      {
        roomType: showtime.room.roomType,
        format: showtime.format,
        startTime: new Date(showtime.publicStartTime),
      },
      seats.length > 0
        ? seats.map((seat) => seat.seatType)
        : [ESeatType.STANDARD],
      canSellChildTicket(showtime.movie.ageRating),
    );
    // Chưa cài giá thì trả null để giao diện báo rõ, không bịa một mức giá rồi lỗi lúc đặt
    const pricePerSeat =
      seatPrices.length > 0
        ? Math.min(...seatPrices.map((price) => price.adult))
        : null;

    return new ApiResponse(true, 'Lấy thông tin suất chiếu thành công', {
      id: showtime.id,
      movieId: showtime.movieId,
      roomId: showtime.roomId,
      publicStartTime: showtime.publicStartTime,
      movieStartTime: showtime.movieStartTime,
      movieEndTime: showtime.movieEndTime,
      roomReleaseTime: showtime.roomReleaseTime,
      preShowMinutes: showtime.preShowMinutes,
      postMovieBufferMinutes: showtime.postMovieBufferMinutes,
      format: showtime.format,
      status: showtime.status,
      isEarlyScreening: showtime.isEarlyScreening,
      languageVersion: showtime.languageVersion,
      createdAt: showtime.createdAt,
      updatedAt: showtime.updatedAt,
      movie: showtime.movie,
      room: {
        id: showtime.room.id,
        cinemaId: showtime.room.cinemaId,
        name: showtime.room.name,
        totalSeats: showtime.room.totalSeats,
        status: showtime.room.status,
        roomType,
        rows: showtime.room.rows,
        columns: showtime.room.columns,
        isCouple: showtime.room.isCouple,
        createdAt: showtime.room.createdAt,
        updatedAt: showtime.room.updatedAt,
        seats,
      },
      roomType,
      rows: showtime.room.rows,
      columns: showtime.room.columns,
      seats,
      pricePerSeat,
      seatPrices,
    });
  }

  async update(
    id: number,
    dto: UpdateShowtimeDto,
  ): Promise<ApiResponse<Showtime>> {
    const showtime = await this.showtimeRepository.findOne({
      where: { id },
      relations: ['movie', 'room'],
    });
    if (!showtime) {
      throw new CustomException(
        HttpStatus.NOT_FOUND,
        'SHOWTIME_NOT_FOUND',
        'Không tìm thấy suất chiếu',
      );
    }

    const oldPublicStart = showtime.publicStartTime;
    const newPublicStart = dto.publicStartTime
      ? new Date(dto.publicStartTime)
      : new Date(showtime.publicStartTime);
    const isCancelled =
      dto.status === EShowtimeStatus.CANCELLED &&
      showtime.status !== EShowtimeStatus.CANCELLED;
    const isTimeChanged = newPublicStart.getTime() !== oldPublicStart.getTime();
    this.assertCanChange(showtime, dto.status, isTimeChanged, newPublicStart);

    if (dto.format !== undefined && dto.format !== showtime.format) {
      this.assertFormatFitsRoom(dto.format, showtime.room.roomType);
    }

    const newPreShow = dto.preShowMinutes ?? showtime.preShowMinutes;
    const newPostBuffer =
      dto.postMovieBufferMinutes ?? showtime.postMovieBufferMinutes;

    if (showtime.movie) {
      // Chỉ kiểm tra khi đổi giờ, để vẫn cập nhật được trạng thái của suất đã chiếu xong
      if (isTimeChanged) {
        showtime.isEarlyScreening = this.assertStartTimeAllowed(
          showtime.movie,
          newPublicStart,
          dto.isEarlyScreening,
        );
      }
      this.assertWithinScreeningEndDate(showtime.movie, newPublicStart);
    }

    const { movieStartTime, movieEndTime, roomReleaseTime } =
      this.calculateTimeSlots(
        newPublicStart,
        showtime.movie.durationMinutes,
        newPreShow,
        newPostBuffer,
      );

    const conflicting = await this.checkConflict(
      showtime.roomId,
      newPublicStart,
      roomReleaseTime,
      id,
    );
    if (conflicting) {
      throw new CustomException(
        HttpStatus.CONFLICT,
        'SHOWTIME_CONFLICT',
        `Suất chiếu bị trùng với suất chiếu #${conflicting.id} trong cùng phòng`,
      );
    }

    if (isCancelled || isTimeChanged) {
      await this.assertCustomersConsidered(id, isCancelled, dto.isConfirmed);
    }

    showtime.publicStartTime = newPublicStart;
    showtime.movieStartTime = movieStartTime;
    showtime.movieEndTime = movieEndTime;
    showtime.roomReleaseTime = roomReleaseTime;
    showtime.preShowMinutes = newPreShow;
    showtime.postMovieBufferMinutes = newPostBuffer;
    if (dto.format !== undefined) showtime.format = dto.format;
    if (dto.status !== undefined) showtime.status = dto.status;
    if (dto.languageVersion !== undefined) {
      showtime.languageVersion = dto.languageVersion;
    }

    const updated = await this.rejectOverlap(() =>
      this.dataSource.transaction(async (manager) => {
        const saved = await manager.save(Showtime, showtime);
        // Lưu quyền chọn của khách cùng lúc với giờ mới để không đơn nào bị bỏ sót
        if (isTimeChanged && !isCancelled) {
          await recordScheduleChange(
            manager,
            id,
            oldPublicStart,
            newPublicStart,
          );
        }
        return saved;
      }),
    );
    await this.invalidateHomeCache();

    if (isCancelled) {
      this.eventEmitter.emit('showtime.cancelled', {
        showtimeId: updated.id,
        movieTitle: showtime.movie?.title ?? '',
      });
    } else if (isTimeChanged) {
      this.eventEmitter.emit('showtime.changed', {
        showtimeId: updated.id,
        movieTitle: showtime.movie?.title ?? '',
      });
    }

    return new ApiResponse(true, 'Cập nhật suất chiếu thành công', updated);
  }

  async remove(id: number): Promise<ApiResponse<null>> {
    const showtime = await this.showtimeRepository.findOne({ where: { id } });
    if (!showtime) {
      throw new CustomException(
        HttpStatus.NOT_FOUND,
        'SHOWTIME_NOT_FOUND',
        'Không tìm thấy suất chiếu',
      );
    }

    const [bookingCount, ticketCount] = await Promise.all([
      this.bookingRepository.count({ where: { showtimeId: id } }),
      this.ticketRepository.count({ where: { showtimeId: id } }),
    ]);

    if (bookingCount > 0 || ticketCount > 0) {
      throw new CustomException(
        HttpStatus.CONFLICT,
        'SHOWTIME_IN_USE',
        'Không thể xóa suất chiếu đã có đơn đặt vé hoặc vé phát sinh; hãy hủy suất chiếu thay vì xóa',
      );
    }

    await this.showtimeRepository.remove(showtime);
    await this.invalidateHomeCache();
    return new ApiResponse(true, 'Xóa suất chiếu thành công', null);
  }

  async getByMovieId(
    movieId: number,
  ): Promise<ApiResponse<Record<string, ScheduledShowtime[]>>> {
    const now = new Date();
    const windowEnd = new Date(
      now.getTime() + DEFAULT_SCHEDULE_WINDOW_DAYS * 24 * 3600 * 1000,
    );

    const showtimes = await this.showtimeRepository
      .createQueryBuilder('showtime')
      // Ẩn suất của rạp hoặc phòng đang ngưng và của phim đã ngừng chiếu
      .innerJoin('showtime.movie', 'movie', 'movie.status != :stopped', {
        stopped: EMovieStatus.STOPPED,
      })
      .innerJoinAndSelect(
        'showtime.room',
        'room',
        'room.status = :roomActive',
        {
          roomActive: ERoomStatus.ACTIVE,
        },
      )
      .innerJoinAndSelect(
        'room.cinema',
        'cinema',
        'cinema.status = :cinemaActive',
        { cinemaActive: ECinemaStatus.ACTIVE },
      )
      .where('showtime.movieId = :movieId', { movieId })
      .andWhere('showtime.status IN (:...statuses)', {
        statuses: [EShowtimeStatus.SCHEDULED, EShowtimeStatus.ACTIVE],
      })
      .andWhere('showtime.publicStartTime > :now', { now })
      .andWhere('showtime.publicStartTime <= :windowEnd', { windowEnd })
      .orderBy('showtime.publicStartTime', 'ASC')
      .getMany();

    return new ApiResponse(
      true,
      'Lấy suất chiếu theo phim thành công',
      this.groupByDateVN(await this.availabilityService.attach(showtimes)),
    );
  }

  /**
   * Lấy lịch chiếu theo rạp có giới hạn khung ngày (mặc định 14 ngày tới, tối đa 31 ngày)
   * để triệt tiêu truy vấn không giới hạn toàn bộ lịch sử suất chiếu.
   */
  async getByCinemaId(
    cinemaId: number,
    query?: GetCinemaShowtimesQueryDto,
  ): Promise<ApiResponse<Record<string, ScheduledShowtime[]>>> {
    const now = new Date();
    const fromBound = query?.fromDate
      ? this.parseDateStartVN(query.fromDate)
      : query?.includePast
        ? new Date(
            now.getTime() - DEFAULT_SCHEDULE_WINDOW_DAYS * 24 * 3600 * 1000,
          )
        : now;
    const toBound = query?.toDate
      ? this.parseDateEndVN(query.toDate)
      : new Date(
          fromBound.getTime() + DEFAULT_SCHEDULE_WINDOW_DAYS * 24 * 3600 * 1000,
        );

    const maxSpanMs = MAX_BULK_CREATE_DAYS * 24 * 3600 * 1000;
    if (toBound.getTime() - fromBound.getTime() > maxSpanMs) {
      throw new CustomException(
        HttpStatus.BAD_REQUEST,
        'DATE_RANGE_TOO_LARGE',
        `Khoảng thời gian tra cứu lịch chiếu tối đa là ${MAX_BULK_CREATE_DAYS} ngày`,
      );
    }

    const qb = this.showtimeRepository
      .createQueryBuilder('showtime')
      .leftJoinAndSelect('showtime.movie', 'movie')
      .leftJoinAndSelect('showtime.room', 'room')
      .where('room.cinemaId = :cinemaId', { cinemaId })
      .andWhere('showtime.publicStartTime >= :fromBound', { fromBound })
      .andWhere('showtime.publicStartTime <= :toBound', { toBound })
      .orderBy('showtime.publicStartTime', 'ASC');

    if (!query?.includePast) {
      // Khách chỉ thấy suất thật sự đặt được
      qb.innerJoin('room.cinema', 'cinema')
        .andWhere('showtime.status IN (:...statuses)', {
          statuses: [EShowtimeStatus.SCHEDULED, EShowtimeStatus.ACTIVE],
        })
        .andWhere('room.status = :roomActive', {
          roomActive: ERoomStatus.ACTIVE,
        })
        .andWhere('cinema.status = :cinemaActive', {
          cinemaActive: ECinemaStatus.ACTIVE,
        })
        .andWhere('movie.status != :stopped', {
          stopped: EMovieStatus.STOPPED,
        });
    }

    const showtimes = await qb.getMany();
    return new ApiResponse(
      true,
      'Lấy suất chiếu theo rạp thành công',
      this.groupByDateVN(await this.availabilityService.attach(showtimes)),
    );
  }

  // ─── PRIVATE HELPERS ──────────────────────────────────────────────────

  /**
   * Chặn xếp lịch vào thời điểm đã qua, hoặc trước ngày khởi chiếu mà không chọn "Chiếu sớm".
   *
   * @returns true nếu đây là suất chiếu sớm
   * @throws CustomException (400) Khi giờ chiếu không hợp lệ
   */
  private assertStartTimeAllowed(
    movie: Movie,
    publicStart: Date,
    isEarlyAllowed: boolean | undefined,
  ): boolean {
    if (publicStart.getTime() <= Date.now()) {
      throw new CustomException(
        HttpStatus.BAD_REQUEST,
        'SHOWTIME_IN_PAST',
        'Giờ chiếu phải ở thời điểm trong tương lai',
      );
    }

    const isEarly =
      !!movie.releaseDate &&
      publicStart < this.parseDateStartVN(movie.releaseDate);
    if (isEarly && !isEarlyAllowed) {
      throw new CustomException(
        HttpStatus.BAD_REQUEST,
        'EARLY_SCREENING_REQUIRED',
        `Phim "${movie.title}" khởi chiếu từ ngày ${this.extractDateOnlyString(movie.releaseDate)}. Hãy chọn "Chiếu sớm" nếu muốn chiếu trước ngày này`,
      );
    }
    return isEarly;
  }

  /** Phim Việt chiếu nguyên bản, phim nước ngoài mặc định có phụ đề. */
  private defaultLanguage(movie: Movie): ELanguageVersion {
    return movie.language?.trim() === VIETNAMESE_LANGUAGE
      ? ELanguageVersion.ORIGINAL
      : ELanguageVersion.SUBTITLED;
  }

  private assertCinemaActive(cinema: Cinema | undefined): void {
    if (cinema && cinema.status !== ECinemaStatus.ACTIVE) {
      throw new CustomException(
        HttpStatus.BAD_REQUEST,
        'CINEMA_NOT_ACTIVE',
        'Rạp đang tạm ngưng nên không thể xếp suất chiếu',
      );
    }
  }

  /** Phòng IMAX chỉ chiếu định dạng IMAX, các phòng khác chiếu 2D hoặc 3D. */
  private isFormatFit(format: EMovieFormat, roomType: ERoomType): boolean {
    return (format === EMovieFormat.IMAX) === (roomType === ERoomType.IMAX);
  }

  private assertFormatFitsRoom(
    format: EMovieFormat,
    roomType: ERoomType,
  ): void {
    if (!this.isFormatFit(format, roomType)) {
      throw new CustomException(
        HttpStatus.BAD_REQUEST,
        'FORMAT_ROOM_MISMATCH',
        roomType === ERoomType.IMAX
          ? 'Phòng IMAX chỉ chiếu được định dạng IMAX'
          : 'Định dạng IMAX chỉ chiếu được ở phòng IMAX',
      );
    }
  }

  /** Phim đã ngừng chỉ được xếp suất khi quản lý đồng ý mở lại phim. */
  private assertMovieCanReopen(
    movie: Movie,
    isConfirmed: boolean | undefined,
  ): void {
    if (movie.status === EMovieStatus.STOPPED && !isConfirmed) {
      this.impactService.requireConfirmation(
        `Phim "${movie.title}" đang ở trạng thái đã ngừng chiếu. Nếu tiếp tục, phim sẽ được mở lại.`,
      );
    }
  }

  private async reopenMovie(
    manager: EntityManager,
    movie: Movie,
  ): Promise<void> {
    if (movie.status !== EMovieStatus.STOPPED) {
      return;
    }
    const isReleased =
      !movie.releaseDate || toDateOnly(movie.releaseDate) <= vietnamToday();
    await manager.update(
      Movie,
      { id: movie.id },
      {
        status: isReleased
          ? EMovieStatus.NOW_SHOWING
          : EMovieStatus.COMING_SOON,
      },
    );
  }

  /**
   * Suất đã hủy hoặc đã chiếu xong là trạng thái cuối, vì vé cũ đã được hoàn hoặc đã dùng.
   *
   * @throws CustomException (409) Khi thay đổi không hợp lệ với trạng thái hiện tại
   */
  private assertCanChange(
    showtime: Showtime,
    nextStatus: EShowtimeStatus | undefined,
    isTimeChanged: boolean,
    nextStart: Date,
  ): void {
    if (
      showtime.status === EShowtimeStatus.CANCELLED ||
      showtime.status === EShowtimeStatus.COMPLETED
    ) {
      throw new CustomException(
        HttpStatus.CONFLICT,
        'SHOWTIME_CLOSED',
        'Suất chiếu đã hủy hoặc đã chiếu xong nên không thể thay đổi. Hãy tạo suất mới',
      );
    }

    const now = Date.now();
    const hasStarted = showtime.publicStartTime.getTime() <= now;
    if (isTimeChanged && hasStarted) {
      throw new CustomException(
        HttpStatus.CONFLICT,
        'SHOWTIME_ALREADY_STARTED',
        'Suất chiếu đã bắt đầu nên không thể đổi giờ',
      );
    }

    // Trạng thái còn lại do hệ thống tự chuyển theo giờ, không cho đặt sai với thời gian thật
    const isWrongCompleted =
      nextStatus === EShowtimeStatus.COMPLETED &&
      showtime.roomReleaseTime.getTime() > now;
    const isWrongActive =
      nextStatus === EShowtimeStatus.ACTIVE &&
      showtime.status !== EShowtimeStatus.ACTIVE &&
      nextStart.getTime() > now;
    const isWrongScheduled =
      nextStatus === EShowtimeStatus.SCHEDULED && hasStarted;
    if (isWrongCompleted || isWrongActive || isWrongScheduled) {
      throw new CustomException(
        HttpStatus.CONFLICT,
        'SHOWTIME_STATUS_INVALID',
        'Trạng thái này không khớp với giờ chiếu của suất',
      );
    }
  }

  /** Suất đã có khách đặt thì quản lý phải xác nhận trước khi hủy hoặc đổi giờ. */
  private async assertCustomersConsidered(
    showtimeId: number,
    isCancelled: boolean,
    isConfirmed: boolean | undefined,
  ): Promise<void> {
    if (isConfirmed) {
      return;
    }
    const affected = await this.impactService.countOrders(showtimeId);
    if (affected.orderCount === 0) {
      return;
    }
    if (isCancelled) {
      this.impactService.assertCancelConfirmed([affected], false);
    }
    this.impactService.requireConfirmation(
      `Suất này có ${affected.orderCount} đơn với ${affected.seatCount} ghế đã đặt. Khách sẽ được gửi email để chọn giữ vé hoặc hoàn tiền.`,
    );
  }

  private assertWithinScreeningEndDate(movie: Movie, publicStart: Date): void {
    if (!movie.screeningEndDate) {
      return;
    }
    const endBound = this.parseDateEndVN(movie.screeningEndDate);
    if (publicStart > endBound) {
      throw new CustomException(
        HttpStatus.BAD_REQUEST,
        'MOVIE_SCREENING_EXPIRED',
        `Phim "${movie.title}" chỉ được chiếu đến hết ngày ${this.extractDateOnlyString(movie.screeningEndDate)}`,
      );
    }
  }

  /**
   * Đổi lỗi ràng buộc chống trùng phòng của PostgreSQL thành lỗi nghiệp vụ.
   * Ràng buộc này chặn trường hợp hai quản lý cùng tạo suất trong một thời điểm.
   */
  private async rejectOverlap<T>(write: () => Promise<T>): Promise<T> {
    try {
      return await write();
    } catch (error) {
      if (
        error instanceof QueryFailedError &&
        (error.driverError as { code?: string }).code === PG_EXCLUSION_VIOLATION
      ) {
        throw new CustomException(
          HttpStatus.CONFLICT,
          'SHOWTIME_CONFLICT',
          'Phòng chiếu vừa được xếp một suất khác trùng giờ, vui lòng tải lại lịch',
        );
      }
      throw error;
    }
  }

  private toClientRoomType(
    roomType: ERoomType,
  ): 'standard' | 'vip' | 'imax' | 'couple' {
    return roomType.toLowerCase() as 'standard' | 'vip' | 'imax' | 'couple';
  }

  private resolveShowtimeSeatStatus(
    seatStatus: ESeatStatus,
    holdStatus?: ESeatHoldStatus,
  ): 'available' | 'booked' | 'selected' {
    if (seatStatus === ESeatStatus.MAINTENANCE) return 'booked';
    if (holdStatus === ESeatHoldStatus.CONFIRMED) return 'booked';
    if (holdStatus === ESeatHoldStatus.HOLDING) return 'selected';
    return 'available';
  }

  /**
   * Gom nhóm suất chiếu theo ngày lịch Việt Nam (YYYY-MM-DD, Asia/Ho_Chi_Minh)
   * tránh lệch suất chiếu 00:00–06:59 sang ngày hôm trước như khi dùng toISOString().
   */
  private groupByDateVN(
    showtimes: ScheduledShowtime[],
  ): Record<string, ScheduledShowtime[]> {
    const formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone: VIETNAM_TIMEZONE,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });

    const grouped: Record<string, ScheduledShowtime[]> = {};
    for (const showtime of showtimes) {
      const dateKey = formatter.format(new Date(showtime.publicStartTime));
      if (!grouped[dateKey]) {
        grouped[dateKey] = [];
      }
      grouped[dateKey].push(showtime);
    }
    return grouped;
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
