import { Room } from '../entities/room.entity';
import { Seat } from '../entities/seat.entity';
import { ERoomType, ESeatType } from '../enums/cinema.enum';

export const MAX_LAYOUT_ROWS = 26;
export const MAX_LAYOUT_COLUMNS = 40;
const COUPLE_SEAT_CELLS = 2;
// Phòng hẹp hơn mức này thì lối đi giữa không cần thiết
const MIN_COLUMNS_FOR_AISLE = 6;

export interface ISeatCell {
  gridRow: number;
  gridColumn: number;
}

/** Số ô ngang mà một ghế chiếm trên lưới. */
export function seatSpan(seatType: ESeatType): number {
  return seatType === ESeatType.COUPLE ? COUPLE_SEAT_CELLS : 1;
}

/** Loại ghế được phép đặt trong từng loại phòng, vì giá gốc tính theo loại phòng. */
export function allowedSeatTypes(roomType: ERoomType): ESeatType[] {
  if (roomType === ERoomType.COUPLE) return [ESeatType.COUPLE];
  if (roomType === ERoomType.VIP) return [ESeatType.VIP, ESeatType.COUPLE];
  return [ESeatType.STANDARD, ESeatType.VIP, ESeatType.COUPLE];
}

/** Loại ghế để bán và hiển thị; phòng tạo trước khi có cột loại ghế thì suy từ loại phòng. */
export function resolveSeatType(
  seat: Pick<Seat, 'seatType'>,
  roomType: ERoomType,
): ESeatType {
  if (roomType === ERoomType.COUPLE) return ESeatType.COUPLE;
  if (roomType === ERoomType.VIP && seat.seatType !== ESeatType.COUPLE) {
    return ESeatType.VIP;
  }
  return seat.seatType ?? ESeatType.STANDARD;
}

/** Ô của ghế trên lưới; ghế chưa có vị trí thì xếp theo tên hàng và số ghế. */
export function resolveSeatCell(
  seat: Pick<Seat, 'row' | 'number' | 'seatType' | 'gridRow' | 'gridColumn'>,
  roomType: ERoomType,
): ISeatCell {
  const span = seatSpan(resolveSeatType(seat, roomType));
  return {
    gridRow: seat.gridRow ?? seat.row.charCodeAt(0) - 64,
    gridColumn: seat.gridColumn ?? (seat.number - 1) * span + 1,
  };
}

/** Sơ đồ ban đầu của phòng mới: hàng giữa là ghế VIP với phòng thường và IMAX, có một lối đi giữa. */
export function buildTemplateSeats(
  room: Pick<Room, 'roomType' | 'rows' | 'columns'>,
): Array<Pick<Seat, 'row' | 'number' | 'label' | 'seatType'> & ISeatCell> {
  const firstVipRow = Math.ceil(room.rows / 2);
  const lastVipRow = firstVipRow + Math.floor(room.rows / 3);
  const aisleAfter =
    room.columns >= MIN_COLUMNS_FOR_AISLE
      ? Math.floor(room.columns / 2)
      : room.columns;

  return Array.from({ length: room.rows }, (_, index) => index + 1).flatMap(
    (gridRow) => {
      const row = String.fromCharCode(64 + gridRow);
      const isVipRow = gridRow >= firstVipRow && gridRow <= lastVipRow;
      const seatType =
        room.roomType === ERoomType.COUPLE
          ? ESeatType.COUPLE
          : room.roomType === ERoomType.VIP || isVipRow
            ? ESeatType.VIP
            : ESeatType.STANDARD;
      return Array.from({ length: room.columns }, (_, index) => index + 1).map(
        (number) => ({
          row,
          number,
          label: `${row}${number}`,
          seatType,
          gridRow,
          gridColumn:
            (number - 1) * seatSpan(seatType) +
            1 +
            (number > aisleAfter ? 1 : 0),
        }),
      );
    },
  );
}
