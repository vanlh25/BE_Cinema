import { HttpStatus, Injectable } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, IsNull, Repository } from 'typeorm';
import { ApiResponse } from '../../core/dto/ApiResponse.dto';
import { CustomException } from '../../core/exceptions/custom.exception';
import { SeatHold } from '../booking/entities/seat-hold.entity';
import { ESeatHoldStatus } from '../booking/enums/booking.enum';
import { CloudinaryService } from '../cloudinary/cloudinary.service';
import { HOME_CACHE_KEY } from '../home/home.service';
import { RedisService } from '../redis/redis.service';
import { Showtime } from '../showtime/entities/showtime.entity';
import {
  IAffectedShowtime,
  IImpactScope,
  ShowtimeImpactService,
} from '../showtime/showtime-impact.service';
import { EShowtimeStatus } from '../showtime/enums/EShowTimeStatus.enum';
import { Ticket } from '../ticket/entities/ticket.entity';
import { ETicketStatus } from '../ticket/enums/ticket.enum';
import {
  CreateCinemaDto,
  GetCinemasQueryDto,
  UpdateCinemaDto,
} from './dto/cinema.dto';
import { CreateRoomDto, UpdateRoomDto } from './dto/room.dto';
import { GenerateSeatsDto } from './dto/seat.dto';
import { Cinema } from './entities/cinema.entity';
import { RoomTypeConfig } from './entities/room-type-config.entity';
import { Room } from './entities/room.entity';
import { Seat } from './entities/seat.entity';
import {
  ECinemaStatus,
  ERoomStatus,
  ERoomType,
  ESeatStatus,
  ESeatType,
} from './enums/cinema.enum';
import {
  buildTemplateSeats,
  resolveSeatCell,
  resolveSeatType,
} from './utils/seat-layout';

export type ClientRoomType = 'standard' | 'vip' | 'imax' | 'couple';
export type ClientSeatStatus = 'available' | 'booked' | 'selected';

export interface IRoomSeatItem {
  seatId: number;
  row: string;
  column: number;
  status: Exclude<ClientSeatStatus, 'selected'>;
  isCouple: boolean;
  seatType: ESeatType;
  gridRow: number;
  gridColumn: number;
}

export interface IRoomDetailResponse {
  id: number;
  cinemaId: number;
  name: string;
  totalSeats: number;
  status: ERoomStatus;
  roomType: ClientRoomType;
  rows: number;
  columns: number;
  isCouple: boolean;
  createdAt: Date;
  updatedAt: Date;
  cinema?: Cinema;
  seats: IRoomSeatItem[];
}

@Injectable()
export class CinemaService {
  constructor(
    @InjectRepository(Cinema)
    private readonly cinemaRepository: Repository<Cinema>,
    @InjectRepository(Room)
    private readonly roomRepository: Repository<Room>,
    @InjectRepository(Seat)
    private readonly seatRepository: Repository<Seat>,
    @InjectRepository(RoomTypeConfig)
    private readonly roomTypeConfigRepository: Repository<RoomTypeConfig>,
    @InjectRepository(Showtime)
    private readonly showtimeRepository: Repository<Showtime>,
    @InjectRepository(Ticket)
    private readonly ticketRepository: Repository<Ticket>,
    @InjectRepository(SeatHold)
    private readonly seatHoldRepository: Repository<SeatHold>,
    @InjectDataSource()
    private readonly dataSource: DataSource,
    private readonly redisService: RedisService,
    private readonly impactService: ShowtimeImpactService,
    private readonly cloudinaryService: CloudinaryService,
  ) {}

  private toClientRoomType(roomType: ERoomType): ClientRoomType {
    return roomType.toLowerCase() as ClientRoomType;
  }

  private mapRoomSeatStatus(seat: Seat): Exclude<ClientSeatStatus, 'selected'> {
    return seat.status === ESeatStatus.MAINTENANCE ? 'booked' : 'available';
  }

  private async getRoomTypeConfigOrThrow(
    roomType: ERoomType,
  ): Promise<RoomTypeConfig> {
    const config = await this.roomTypeConfigRepository.findOne({
      where: { roomType },
    });

    if (!config) {
      throw new CustomException(
        HttpStatus.BAD_REQUEST,
        'ROOM_TYPE_CONFIG_NOT_FOUND',
        `Chưa cấu hình sơ đồ ghế cho loại phòng ${roomType}`,
      );
    }

    return config;
  }

  /**
   * Tạo lại toàn bộ ghế của phòng theo sơ đồ mẫu của loại phòng.
   */
  private async generateSeatsWithManager(
    manager: EntityManager,
    room: Room,
  ): Promise<Seat[]> {
    await manager.delete(Seat, { roomId: room.id });

    const seats = buildTemplateSeats(room).map((seat) =>
      manager.create(Seat, {
        ...seat,
        roomId: room.id,
        status: ESeatStatus.EMPTY,
      }),
    );

    const savedSeats = await manager.save(Seat, seats);
    if (room.totalSeats !== savedSeats.length) {
      room.totalSeats = savedSeats.length;
      await manager.save(Room, room);
    }

    return savedSeats;
  }

  private async assertRoomSeatsSafeToReset(roomId: number): Promise<void> {
    const [showtimeCount, ticketCount] = await Promise.all([
      this.showtimeRepository.count({ where: { roomId } }),
      this.ticketRepository
        .createQueryBuilder('ticket')
        .innerJoin('ticket.seat', 'seat')
        .where('seat.roomId = :roomId', { roomId })
        .getCount(),
    ]);

    if (showtimeCount > 0 || ticketCount > 0) {
      throw new CustomException(
        HttpStatus.CONFLICT,
        'ROOM_IN_USE',
        'Không thể xóa hoặc tạo lại sơ đồ ghế vì phòng đã có suất chiếu hoặc vé phát sinh',
      );
    }
  }

  // ─── CINEMA CRUD ──────────────────────────────────────────────────────

  async createCinema(dto: CreateCinemaDto): Promise<ApiResponse<Cinema>> {
    const normalizedName = dto.name.trim();
    const existing = await this.cinemaRepository
      .createQueryBuilder('cinema')
      .where('LOWER(cinema.name) = LOWER(:name)', { name: normalizedName })
      .getOne();
    if (existing) {
      throw new CustomException(
        HttpStatus.CONFLICT,
        'CINEMA_NAME_EXISTS',
        'Tên rạp chiếu đã tồn tại',
      );
    }

    const cinema = this.cinemaRepository.create({
      ...dto,
      name: normalizedName,
      address: dto.address.trim(),
      phone: dto.phone?.trim(),
      email: dto.email?.trim(),
      status: dto.status || ECinemaStatus.ACTIVE,
    });
    const saved = await this.cinemaRepository.save(cinema);
    await this.invalidateHomeCache();
    return new ApiResponse(true, 'Tạo rạp chiếu phim thành công', saved);
  }

  async getAllCinemas(
    query: GetCinemasQueryDto,
  ): Promise<ApiResponse<Cinema[]>> {
    const { page, pageSize } = query;
    const skip = (page - 1) * pageSize;
    const builder = this.cinemaRepository.createQueryBuilder('cinema');

    if (query.name) {
      builder.andWhere(`cinema.name ILIKE :name ESCAPE '\\'`, {
        name: `%${this.escapeLikePattern(query.name.trim())}%`,
      });
    }
    if (query.city) {
      builder.andWhere('cinema.city = :city', { city: query.city });
    }
    if (query.address) {
      builder.andWhere(`cinema.address ILIKE :address ESCAPE '\\'`, {
        address: `%${this.escapeLikePattern(query.address.trim())}%`,
      });
    }
    if (query.phone) {
      builder.andWhere(`cinema.phone ILIKE :phone ESCAPE '\\'`, {
        phone: `%${this.escapeLikePattern(query.phone.trim())}%`,
      });
    }
    if (query.email) {
      builder.andWhere(`cinema.email ILIKE :email ESCAPE '\\'`, {
        email: `%${this.escapeLikePattern(query.email.trim())}%`,
      });
    }

    const [cinemas, totalItems] = await builder
      .orderBy('cinema.id', 'DESC')
      .skip(skip)
      .take(pageSize)
      .getManyAndCount();

    const totalPages = Math.ceil(totalItems / pageSize);
    return new ApiResponse(true, 'Lấy danh sách rạp thành công', cinemas, {
      page,
      pageSize,
      totalItems,
      totalPages,
    });
  }

  /** Các tỉnh thành đang có rạp, dùng cho bộ lọc của khách. */
  async getCities(): Promise<ApiResponse<string[]>> {
    const rows = await this.cinemaRepository
      .createQueryBuilder('cinema')
      .select('DISTINCT cinema.city', 'city')
      .where('cinema.city IS NOT NULL')
      .orderBy('city', 'ASC')
      .getRawMany<{ city: string }>();
    return new ApiResponse(
      true,
      'Lấy danh sách tỉnh thành thành công',
      rows.map((row) => row.city),
    );
  }

  /**
   * Thay ảnh đại diện của rạp.
   *
   * @throws CustomException (400) Khi không gửi kèm ảnh
   * @throws CustomException (404) Khi không tìm thấy rạp
   */
  async updateCinemaImage(
    id: number,
    image: Express.Multer.File | undefined,
  ): Promise<ApiResponse<Cinema>> {
    if (!image) {
      throw new CustomException(
        HttpStatus.BAD_REQUEST,
        'IMAGE_REQUIRED',
        'Vui lòng chọn ảnh rạp',
      );
    }
    const cinema = await this.cinemaRepository.findOne({ where: { id } });
    if (!cinema) {
      throw new CustomException(
        HttpStatus.NOT_FOUND,
        'CINEMA_NOT_FOUND',
        'Không tìm thấy rạp chiếu phim',
      );
    }
    const uploaded = await this.cloudinaryService.uploadImage(image);
    cinema.imageUrl = uploaded.secure_url;
    const updated = await this.cinemaRepository.save(cinema);
    return new ApiResponse(true, 'Cập nhật ảnh rạp thành công', updated);
  }

  async getCinemaById(id: number): Promise<ApiResponse<Cinema>> {
    const cinema = await this.cinemaRepository.findOne({
      where: { id },
      relations: ['rooms'],
    });
    if (!cinema) {
      throw new CustomException(
        HttpStatus.NOT_FOUND,
        'CINEMA_NOT_FOUND',
        'Không tìm thấy rạp chiếu phim',
      );
    }
    return new ApiResponse(true, 'Lấy thông tin rạp thành công', cinema);
  }

  async updateCinema(
    id: number,
    dto: UpdateCinemaDto,
  ): Promise<ApiResponse<Cinema>> {
    const cinema = await this.cinemaRepository.findOne({ where: { id } });
    if (!cinema) {
      throw new CustomException(
        HttpStatus.NOT_FOUND,
        'CINEMA_NOT_FOUND',
        'Không tìm thấy rạp chiếu phim',
      );
    }

    if (dto.name) {
      const normalizedName = dto.name.trim();
      const existing = await this.cinemaRepository
        .createQueryBuilder('cinema')
        .where('LOWER(cinema.name) = LOWER(:name)', { name: normalizedName })
        .andWhere('cinema.id != :id', { id })
        .getOne();
      if (existing) {
        throw new CustomException(
          HttpStatus.CONFLICT,
          'CINEMA_NAME_EXISTS',
          'Tên rạp chiếu đã tồn tại',
        );
      }
      cinema.name = normalizedName;
    }

    if (dto.address) cinema.address = dto.address.trim();
    if (dto.city) cinema.city = dto.city;
    if (dto.phone !== undefined) cinema.phone = dto.phone?.trim();
    if (dto.email !== undefined) cinema.email = dto.email?.trim();
    const isSuspended =
      dto.status !== undefined &&
      dto.status !== ECinemaStatus.ACTIVE &&
      cinema.status === ECinemaStatus.ACTIVE;
    if (dto.status !== undefined) cinema.status = dto.status;

    const affected = isSuspended
      ? await this.findSoldShowtimes({ cinemaId: id }, dto.isConfirmed)
      : [];
    const updated = await this.dataSource.transaction(async (manager) => {
      const saved = await manager.save(Cinema, cinema);
      await this.impactService.cancelInTransaction(manager, affected);
      return saved;
    });
    this.impactService.announceCancelled(affected);
    await this.invalidateHomeCache();
    return new ApiResponse(true, 'Cập nhật rạp chiếu thành công', updated);
  }

  async deleteCinema(id: number): Promise<ApiResponse<null>> {
    const cinema = await this.cinemaRepository.findOne({ where: { id } });
    if (!cinema) {
      throw new CustomException(
        HttpStatus.NOT_FOUND,
        'CINEMA_NOT_FOUND',
        'Không tìm thấy rạp chiếu phim',
      );
    }

    const roomCount = await this.roomRepository.count({
      where: { cinemaId: id },
    });
    if (roomCount > 0) {
      throw new CustomException(
        HttpStatus.CONFLICT,
        'CINEMA_HAS_ROOMS',
        'Không thể xóa rạp khi vẫn còn phòng chiếu trực thuộc',
      );
    }

    await this.cinemaRepository.remove(cinema);
    await this.invalidateHomeCache();
    return new ApiResponse(true, 'Xóa rạp chiếu thành công', null);
  }

  // ─── ROOM CRUD ────────────────────────────────────────────────────────

  async createRoom(
    cinemaId: number,
    dto: CreateRoomDto,
  ): Promise<ApiResponse<Room>> {
    const cinema = await this.cinemaRepository.findOne({
      where: { id: cinemaId },
    });
    if (!cinema) {
      throw new CustomException(
        HttpStatus.NOT_FOUND,
        'CINEMA_NOT_FOUND',
        'Không tìm thấy rạp chiếu phim',
      );
    }

    const roomTypeConfig = await this.getRoomTypeConfigOrThrow(dto.roomType);

    // Bọc tạo phòng + sinh sơ đồ ghế trong 1 PostgreSQL Transaction để không bị phòng rỗng ghế khi lỗi
    const saved = await this.dataSource.transaction(async (manager) => {
      const room = manager.create(Room, {
        cinemaId,
        name: dto.name.trim(),
        roomType: dto.roomType,
        status: dto.status ?? ERoomStatus.ACTIVE,
        rows: roomTypeConfig.rows,
        columns: roomTypeConfig.columns,
        totalSeats: roomTypeConfig.totalSeats,
        isCouple: roomTypeConfig.isCouple,
      });
      const createdRoom = await manager.save(Room, room);
      await this.generateSeatsWithManager(manager, createdRoom);
      return createdRoom;
    });

    await this.invalidateHomeCache();
    return new ApiResponse(true, 'Tạo phòng chiếu thành công', saved);
  }

  async getRoomsByCinemaId(cinemaId: number): Promise<ApiResponse<Room[]>> {
    const cinema = await this.cinemaRepository.findOne({
      where: { id: cinemaId },
    });
    if (!cinema) {
      throw new CustomException(
        HttpStatus.NOT_FOUND,
        'CINEMA_NOT_FOUND',
        'Không tìm thấy rạp chiếu phim',
      );
    }
    const rooms = await this.roomRepository.find({
      where: { cinemaId },
      order: { id: 'ASC' },
    });
    return new ApiResponse(true, 'Lấy danh sách phòng chiếu thành công', rooms);
  }

  async getRoomById(roomId: number): Promise<ApiResponse<IRoomDetailResponse>> {
    const room = await this.roomRepository.findOne({
      where: { id: roomId },
      relations: ['cinema', 'seats'],
    });
    if (!room) {
      throw new CustomException(
        HttpStatus.NOT_FOUND,
        'ROOM_NOT_FOUND',
        'Không tìm thấy phòng chiếu',
      );
    }

    const seats: IRoomSeatItem[] = (room.seats ?? [])
      .filter((seat) => !seat.removedAt)
      .sort((a, b) => a.row.localeCompare(b.row) || a.number - b.number)
      .map((seat) => ({
        seatId: seat.id,
        row: seat.row,
        column: seat.number,
        status: this.mapRoomSeatStatus(seat),
        isCouple: resolveSeatType(seat, room.roomType) === ESeatType.COUPLE,
        seatType: resolveSeatType(seat, room.roomType),
        ...resolveSeatCell(seat, room.roomType),
      }));

    return new ApiResponse(true, 'Lấy thông tin phòng chiếu thành công', {
      id: room.id,
      cinemaId: room.cinemaId,
      name: room.name,
      totalSeats: room.totalSeats,
      status: room.status,
      roomType: this.toClientRoomType(room.roomType),
      rows: room.rows,
      columns: room.columns,
      isCouple: room.isCouple,
      createdAt: room.createdAt,
      updatedAt: room.updatedAt,
      cinema: room.cinema,
      seats,
    });
  }

  async updateRoom(
    roomId: number,
    dto: UpdateRoomDto,
  ): Promise<ApiResponse<Room>> {
    const room = await this.roomRepository.findOne({ where: { id: roomId } });
    if (!room) {
      throw new CustomException(
        HttpStatus.NOT_FOUND,
        'ROOM_NOT_FOUND',
        'Không tìm thấy phòng chiếu',
      );
    }

    if (dto.name !== undefined) room.name = dto.name.trim();
    const isSuspended =
      dto.status !== undefined &&
      dto.status !== ERoomStatus.ACTIVE &&
      room.status === ERoomStatus.ACTIVE;
    if (dto.status !== undefined) room.status = dto.status;

    let needRegenerateSeats = false;
    if (dto.roomType && dto.roomType !== room.roomType) {
      await this.assertRoomSeatsSafeToReset(roomId);
      const config = await this.getRoomTypeConfigOrThrow(dto.roomType);
      room.roomType = dto.roomType;
      room.rows = config.rows;
      room.columns = config.columns;
      room.totalSeats = config.totalSeats;
      room.isCouple = config.isCouple;
      needRegenerateSeats = true;
    }

    const affected = isSuspended
      ? await this.findSoldShowtimes({ roomId }, dto.isConfirmed)
      : [];
    const updated = await this.dataSource.transaction(async (manager) => {
      const savedRoom = await manager.save(Room, room);
      await this.impactService.cancelInTransaction(manager, affected);
      if (needRegenerateSeats) {
        await this.generateSeatsWithManager(manager, savedRoom);
      }
      return savedRoom;
    });

    this.impactService.announceCancelled(affected);
    await this.invalidateHomeCache();
    return new ApiResponse(true, 'Cập nhật phòng chiếu thành công', updated);
  }

  async deleteRoom(roomId: number): Promise<ApiResponse<null>> {
    const room = await this.roomRepository.findOne({ where: { id: roomId } });
    if (!room) {
      throw new CustomException(
        HttpStatus.NOT_FOUND,
        'ROOM_NOT_FOUND',
        'Không tìm thấy phòng chiếu',
      );
    }

    await this.assertRoomSeatsSafeToReset(roomId);

    await this.dataSource.transaction(async (manager) => {
      await manager.delete(Seat, { roomId });
      await manager.remove(Room, room);
    });

    await this.invalidateHomeCache();
    return new ApiResponse(true, 'Xóa phòng chiếu thành công', null);
  }

  // ─── SEAT OPERATIONS ──────────────────────────────────────────────────

  async generateSeats(
    roomId: number,
    _dto: GenerateSeatsDto,
  ): Promise<ApiResponse<Seat[]>> {
    const room = await this.roomRepository.findOne({ where: { id: roomId } });
    if (!room) {
      throw new CustomException(
        HttpStatus.NOT_FOUND,
        'ROOM_NOT_FOUND',
        'Không tìm thấy phòng chiếu',
      );
    }

    await this.assertRoomSeatsSafeToReset(roomId);

    if (!room.rows || !room.columns) {
      const config = await this.getRoomTypeConfigOrThrow(room.roomType);
      room.rows = config.rows;
      room.columns = config.columns;
      room.totalSeats = config.totalSeats;
      room.isCouple = config.isCouple;
    }

    const savedSeats = await this.dataSource.transaction(async (manager) => {
      await manager.save(Room, room);
      return this.generateSeatsWithManager(manager, room);
    });

    return new ApiResponse(
      true,
      `Tạo ${savedSeats.length} ghế thành công`,
      savedSeats,
    );
  }

  async getSeatsByRoomId(roomId: number): Promise<ApiResponse<Seat[]>> {
    const room = await this.roomRepository.findOne({ where: { id: roomId } });
    if (!room) {
      throw new CustomException(
        HttpStatus.NOT_FOUND,
        'ROOM_NOT_FOUND',
        'Không tìm thấy phòng chiếu',
      );
    }
    const seats = await this.seatRepository.find({
      where: { roomId, removedAt: IsNull() },
      order: { row: 'ASC', number: 'ASC' },
    });
    return new ApiResponse(
      true,
      'Lấy danh sách ghế thành công',
      seats.map((seat) =>
        Object.assign(seat, resolveSeatCell(seat, room.roomType), {
          seatType: resolveSeatType(seat, room.roomType),
        }),
      ),
    );
  }

  /**
   * Chuyển trạng thái hoạt động / bảo trì cho từng ghế lẻ trong phòng chiếu.
   * Khi chuyển sang MAINTENANCE, bắt buộc kiểm tra ghế không có vé ACTIVE hoặc lượt giữ ghế còn hiệu lực ở suất chiếu sắp/đang diễn ra.
   */
  async updateSeatStatus(
    roomId: number,
    seatId: number,
    status: ESeatStatus,
  ): Promise<ApiResponse<Seat>> {
    const seat = await this.seatRepository.findOne({
      where: { id: seatId, roomId, removedAt: IsNull() },
    });

    if (!seat) {
      throw new CustomException(
        HttpStatus.NOT_FOUND,
        'SEAT_NOT_FOUND',
        'Không tìm thấy ghế trong phòng chiếu này',
      );
    }

    if (seat.status === status) {
      return new ApiResponse(true, 'Trạng thái ghế không thay đổi', seat);
    }

    if (status === ESeatStatus.MAINTENANCE) {
      const upcomingStatuses = [
        EShowtimeStatus.SCHEDULED,
        EShowtimeStatus.ACTIVE,
      ];
      const now = new Date();

      const [activeTicketCount, activeHoldCount] = await Promise.all([
        this.ticketRepository
          .createQueryBuilder('ticket')
          .innerJoin('ticket.showtime', 'showtime')
          .where('ticket.seatId = :seatId', { seatId })
          .andWhere('ticket.status = :ticketStatus', {
            ticketStatus: ETicketStatus.ACTIVE,
          })
          .andWhere('showtime.status IN (:...upcomingStatuses)', {
            upcomingStatuses,
          })
          .getCount(),
        this.seatHoldRepository
          .createQueryBuilder('hold')
          .innerJoin('hold.showtime', 'showtime')
          .where('hold.seatId = :seatId', { seatId })
          .andWhere('showtime.status IN (:...upcomingStatuses)', {
            upcomingStatuses,
          })
          .andWhere(
            '(hold.status = :confirmedStatus OR (hold.status = :holdingStatus AND hold.expiredAt > :now))',
            {
              confirmedStatus: ESeatHoldStatus.CONFIRMED,
              holdingStatus: ESeatHoldStatus.HOLDING,
              now,
            },
          )
          .getCount(),
      ]);

      if (activeTicketCount > 0 || activeHoldCount > 0) {
        throw new CustomException(
          HttpStatus.CONFLICT,
          'SEAT_IN_USE',
          'Không thể chuyển ghế sang bảo trì vì ghế đang có vé đã bán hoặc đang được giữ ở suất chiếu sắp tới',
        );
      }
    }

    seat.status = status;
    const updated = await this.seatRepository.save(seat);
    const label = updated.label || `${updated.row}${updated.number}`;
    const actionText =
      status === ESeatStatus.MAINTENANCE
        ? `Đã chuyển ghế ${label} sang trạng thái bảo trì`
        : `Đã mở lại ghế ${label} để hoạt động`;

    return new ApiResponse(true, actionText, updated);
  }

  /**
   * Suất đã có khách đặt khi ngưng rạp hoặc phòng. Suất chưa ai đặt giữ nguyên
   * để bán tiếp khi mở lại, vì trong lúc ngưng hệ thống đã chặn đặt vé.
   */
  private async findSoldShowtimes(
    scope: IImpactScope,
    isConfirmed: boolean | undefined,
  ): Promise<IAffectedShowtime[]> {
    const upcoming = await this.impactService.findUpcoming(scope);
    const sold = upcoming.filter((showtime) => showtime.orderCount > 0);
    this.impactService.assertCancelConfirmed(sold, isConfirmed);
    return sold;
  }

  private escapeLikePattern(value: string): string {
    return value.replace(/[\\%_]/g, (char) => `\\${char}`);
  }

  private async invalidateHomeCache(): Promise<void> {
    try {
      await this.redisService.del(HOME_CACHE_KEY);
    } catch {
      // Bỏ qua nếu Redis tạm gián đoạn
    }
  }
}
