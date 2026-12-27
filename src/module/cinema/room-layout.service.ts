import { HttpStatus, Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager, In } from 'typeorm';
import { ApiResponse } from '../../core/dto/ApiResponse.dto';
import { CustomException } from '../../core/exceptions/custom.exception';
import { LayoutSeatDto, UpdateRoomLayoutDto } from './dto/room-layout.dto';
import { Room } from './entities/room.entity';
import { Seat } from './entities/seat.entity';
import { ERoomType, ESeatStatus, ESeatType } from './enums/cinema.enum';
import {
  allowedSeatTypes,
  MAX_LAYOUT_COLUMNS,
  resolveSeatCell,
  resolveSeatType,
  seatSpan,
} from './utils/seat-layout';

export interface ILayoutSeat {
  id: number;
  row: string;
  number: number;
  seatType: ESeatType;
  gridRow: number;
  gridColumn: number;
  status: ESeatStatus;
  // Đã từng có người giữ hoặc mua: không đổi được tên ghế
  isUsed: boolean;
  // Có khách ở suất sắp chiếu: không gỡ và không đổi loại được
  isLocked: boolean;
}

export interface IRoomLayoutResponse {
  roomId: number;
  roomType: ERoomType;
  allowedSeatTypes: ESeatType[];
  seats: ILayoutSeat[];
}

interface ISeatUsage {
  id: number;
  isUsed: boolean;
  isLocked: boolean;
}

/** Đọc và lưu sơ đồ ghế do quản lý vẽ. */
@Injectable()
export class RoomLayoutService {
  constructor(
    @InjectDataSource()
    private readonly dataSource: DataSource,
  ) {}

  /** @throws CustomException (404) Khi không tìm thấy phòng */
  async getLayout(roomId: number): Promise<ApiResponse<IRoomLayoutResponse>> {
    const { manager } = this.dataSource;
    const room = await this.findRoom(manager, roomId);
    const [seats, usage] = await Promise.all([
      manager.find(Seat, { where: { roomId }, order: { id: 'ASC' } }),
      this.loadUsage(manager, roomId),
    ]);
    return new ApiResponse(true, 'Lấy sơ đồ ghế thành công', {
      roomId,
      roomType: room.roomType,
      allowedSeatTypes: allowedSeatTypes(room.roomType),
      seats: seats
        .filter((seat) => !seat.removedAt)
        .map((seat) => ({
          id: seat.id,
          row: seat.row,
          number: seat.number,
          seatType: resolveSeatType(seat, room.roomType),
          ...resolveSeatCell(seat, room.roomType),
          status: seat.status,
          isUsed: usage.get(seat.id)?.isUsed ?? false,
          isLocked: usage.get(seat.id)?.isLocked ?? false,
        })),
    });
  }

  /**
   * Thay sơ đồ ghế của phòng mà không làm hỏng vé cũ: ghế có khách sắp xem giữ nguyên tên và loại,
   * ghế từng bán chỉ được ẩn đi chứ không xóa khỏi database.
   *
   * @throws CustomException (400) Khi ghế chồng nhau, trùng tên hoặc sai loại phòng
   * @throws CustomException (409) Khi gỡ, đổi loại ghế đang có khách hoặc đổi tên ghế từng bán
   */
  async updateLayout(
    roomId: number,
    dto: UpdateRoomLayoutDto,
  ): Promise<ApiResponse<IRoomLayoutResponse>> {
    await this.dataSource.transaction(async (manager) => {
      const room = await this.findRoom(manager, roomId);
      this.assertValidLayout(room.roomType, dto.seats);

      // Bước 1: Khóa mọi ghế của phòng để không ai giữ thêm ghế trong lúc đang đổi sơ đồ
      const current = await manager.find(Seat, {
        where: { roomId },
        order: { id: 'ASC' },
        lock: { mode: 'pessimistic_write' },
      });
      const usage = await this.loadUsage(manager, roomId);
      const activeById = new Map(
        current
          .filter((seat) => !seat.removedAt)
          .map((seat) => [seat.id, seat]),
      );

      // Bước 2: Chia ghế gửi lên thành ghế giữ lại và ghế tạo mới
      const kept: Seat[] = [];
      const added: Array<LayoutSeatDto & { status: ESeatStatus }> = [];
      for (const item of dto.seats) {
        const seat = item.id ? activeById.get(item.id) : undefined;
        if (item.id && !seat) {
          throw new CustomException(
            HttpStatus.CONFLICT,
            'LAYOUT_OUTDATED',
            'Sơ đồ vừa được thay đổi ở nơi khác, vui lòng tải lại trang',
          );
        }
        if (!seat) {
          added.push({ ...item, status: ESeatStatus.EMPTY });
          continue;
        }
        const isRenamed = seat.row !== item.row || seat.number !== item.number;
        if (isRenamed && usage.get(seat.id)?.isUsed) {
          throw new CustomException(
            HttpStatus.CONFLICT,
            'SEAT_RENAME_NOT_ALLOWED',
            `Ghế ${this.nameOf(seat)} đã từng bán vé nên không đổi tên được`,
          );
        }
        if (isRenamed) {
          // Ghế chưa ai dùng: bỏ dòng cũ và tạo lại để hai ghế đổi tên cho nhau không bị trùng khóa
          added.push({ ...item, status: seat.status });
          continue;
        }
        if (
          usage.get(seat.id)?.isLocked &&
          resolveSeatType(seat, room.roomType) !== item.seatType
        ) {
          throw this.lockedSeats([seat]);
        }
        seat.seatType = item.seatType;
        seat.gridRow = item.gridRow;
        seat.gridColumn = item.gridColumn;
        kept.push(seat);
      }

      // Bước 3: Gỡ ghế không còn trên sơ đồ; ghế từng bán chỉ ẩn vì vé cũ còn trỏ tới
      const keptIds = new Set(kept.map((seat) => seat.id));
      const dropped = [...activeById.values()].filter(
        (seat) => !keptIds.has(seat.id),
      );
      const locked = dropped.filter((seat) => usage.get(seat.id)?.isLocked);
      if (locked.length > 0) {
        throw this.lockedSeats(locked);
      }
      const hidden = dropped.filter((seat) => usage.get(seat.id)?.isUsed);
      const deletable = dropped.filter((seat) => !usage.get(seat.id)?.isUsed);
      if (deletable.length > 0) {
        await manager.delete(Seat, {
          id: In(deletable.map((seat) => seat.id)),
        });
      }
      for (const seat of hidden) {
        seat.removedAt = new Date();
        // Để trạng thái bảo trì cho mọi nơi đang kiểm tra trạng thái đều không bán ghế này
        seat.status = ESeatStatus.MAINTENANCE;
      }

      // Bước 4: Ghế mới trùng tên với ghế đã ẩn thì dùng lại dòng cũ
      const removedByName = new Map(
        current
          .filter((seat) => seat.removedAt)
          .map((seat) => [this.nameOf(seat), seat]),
      );
      const revived: Seat[] = [];
      const created: Seat[] = [];
      for (const { id: _id, ...item } of added) {
        const old = removedByName.get(this.nameOf(item));
        if (old) {
          revived.push(Object.assign(old, item, { removedAt: null }));
        } else {
          created.push(
            manager.create(Seat, { ...item, roomId, label: this.nameOf(item) }),
          );
        }
      }
      await this.saveKeptSeats(manager, kept);
      await manager.save(Seat, [...new Set([...hidden, ...revived])]);
      if (created.length > 0) {
        await manager.insert(Seat, created);
      }

      // Bước 5: Cập nhật số liệu tổng của phòng
      room.totalSeats = dto.seats.length;
      room.rows = Math.max(...dto.seats.map((seat) => seat.gridRow));
      room.columns = Math.max(
        ...dto.seats.map(
          (seat) => seat.gridColumn + seatSpan(seat.seatType) - 1,
        ),
      );
      await manager.save(Room, room);
    });
    const layout = await this.getLayout(roomId);
    return new ApiResponse(true, 'Đã lưu sơ đồ ghế', layout.data);
  }

  /** Ghi loại và vị trí của mọi ghế giữ lại bằng một câu lệnh, vì phòng lớn có hàng trăm ghế. */
  private async saveKeptSeats(
    manager: EntityManager,
    seats: Seat[],
  ): Promise<void> {
    if (seats.length === 0) {
      return;
    }
    await manager.query(
      `UPDATE "seats" s
       SET "seatType" = v."seatType"::"public"."seats_seattype_enum", "gridRow" = v."gridRow", "gridColumn" = v."gridColumn"
       FROM unnest($1::int[], $2::text[], $3::int[], $4::int[]) AS v("id", "seatType", "gridRow", "gridColumn")
       WHERE s."id" = v."id"`,
      [
        seats.map((seat) => seat.id),
        seats.map((seat) => seat.seatType),
        seats.map((seat) => seat.gridRow),
        seats.map((seat) => seat.gridColumn),
      ],
    );
  }

  private assertValidLayout(roomType: ERoomType, seats: LayoutSeatDto[]): void {
    const allowed = allowedSeatTypes(roomType);
    const cells = new Set<string>();
    const names = new Set<string>();
    const ids = new Set<number>();
    const gridRowByLabel = new Map<string, number>();
    const labelByGridRow = new Map<number, string>();

    for (const seat of seats) {
      const name = this.nameOf(seat);
      if (!allowed.includes(seat.seatType)) {
        throw this.invalidLayout(
          `Ghế ${name} không đúng loại ghế dùng trong phòng này`,
        );
      }
      if (names.has(name) || (seat.id && ids.has(seat.id))) {
        throw this.invalidLayout(`Ghế ${name} bị trùng`);
      }
      names.add(name);
      if (seat.id) ids.add(seat.id);

      // Một hàng chỉ có một chữ cái, để tên ghế luôn chỉ đúng một dãy
      const rowOfLabel = gridRowByLabel.get(seat.row) ?? seat.gridRow;
      const labelOfRow = labelByGridRow.get(seat.gridRow) ?? seat.row;
      if (rowOfLabel !== seat.gridRow || labelOfRow !== seat.row) {
        throw this.invalidLayout(`Hàng ghế ${seat.row} bị lẫn với hàng khác`);
      }
      gridRowByLabel.set(seat.row, seat.gridRow);
      labelByGridRow.set(seat.gridRow, seat.row);

      const span = seatSpan(seat.seatType);
      if (seat.gridColumn + span - 1 > MAX_LAYOUT_COLUMNS) {
        throw this.invalidLayout(`Ghế ${name} nằm ngoài sơ đồ`);
      }
      for (let offset = 0; offset < span; offset += 1) {
        const cell = `${seat.gridRow}:${seat.gridColumn + offset}`;
        if (cells.has(cell)) {
          throw this.invalidLayout(`Ghế ${name} chồng lên ghế khác`);
        }
        cells.add(cell);
      }
    }
  }

  private async findRoom(
    manager: EntityManager,
    roomId: number,
  ): Promise<Room> {
    const room = await manager.findOne(Room, { where: { id: roomId } });
    if (!room) {
      throw new CustomException(
        HttpStatus.NOT_FOUND,
        'ROOM_NOT_FOUND',
        'Không tìm thấy phòng chiếu',
      );
    }
    return room;
  }

  private async loadUsage(
    manager: EntityManager,
    roomId: number,
  ): Promise<Map<number, ISeatUsage>> {
    const rows = await manager.query<ISeatUsage[]>(
      `SELECT s."id",
         EXISTS (SELECT 1 FROM "tickets" t WHERE t."seatId" = s."id")
           OR EXISTS (SELECT 1 FROM "seat_holds" h WHERE h."seatId" = s."id") AS "isUsed",
         EXISTS (
           SELECT 1 FROM "seat_holds" h
           JOIN "showtimes" st ON st."id" = h."showtimeId"
           WHERE h."seatId" = s."id" AND st."status" IN ('SCHEDULED', 'ACTIVE')
             AND (h."status" = 'CONFIRMED' OR (h."status" = 'HOLDING' AND h."expiredAt" > now()))
         ) AS "isLocked"
       FROM "seats" s WHERE s."roomId" = $1`,
      [roomId],
    );
    return new Map(rows.map((row) => [row.id, row]));
  }

  private nameOf(seat: { row: string; number: number }): string {
    return `${seat.row}${seat.number}`;
  }

  private invalidLayout(message: string): CustomException {
    return new CustomException(
      HttpStatus.BAD_REQUEST,
      'INVALID_LAYOUT',
      message,
    );
  }

  private lockedSeats(seats: Seat[]): CustomException {
    const names = seats.map((seat) => this.nameOf(seat)).join(', ');
    return new CustomException(
      HttpStatus.CONFLICT,
      'SEAT_IN_USE',
      `Ghế ${names} đang có khách ở suất sắp chiếu nên không gỡ hoặc đổi loại được`,
    );
  }
}
