import { Seat } from '../../cinema/entities/seat.entity';
import {
  ERoomType,
  ESeatStatus,
  ESeatType,
} from '../../cinema/enums/cinema.enum';
import {
  resolveSeatCell,
  resolveSeatType,
} from '../../cinema/utils/seat-layout';

type GapSeat = Pick<
  Seat,
  'id' | 'row' | 'number' | 'seatType' | 'gridRow' | 'gridColumn' | 'status'
>;

/**
 * Tìm các ghế trống bị kẹt một mình vì lựa chọn của khách.
 * Lối đi, tường, ghế đôi và ghế đã có người đều chia hàng thành từng dãy. Trong một dãy trống,
 * nếu chọn xong chỉ còn đúng một ghế thì không có cách nào khác nên vẫn cho chọn.
 *
 * @param seats Mọi ghế của phòng
 * @param takenIds Ghế người khác đang giữ hoặc đã mua
 * @param selectedIds Ghế khách đang chọn
 * @returns Tên các ghế bị bỏ lẻ, rỗng khi lựa chọn hợp lệ
 */
export function findSingleSeatGaps(
  seats: GapSeat[],
  roomType: ERoomType,
  takenIds: ReadonlySet<number>,
  selectedIds: ReadonlySet<number>,
): string[] {
  // Bước 1: Chỉ xét ghế đơn còn mua được, xếp theo ô trên lưới
  const open = seats
    .filter(
      (seat) =>
        resolveSeatType(seat, roomType) !== ESeatType.COUPLE &&
        (selectedIds.has(seat.id) ||
          (seat.status !== ESeatStatus.MAINTENANCE && !takenIds.has(seat.id))),
    )
    .map((seat) => ({ seat, ...resolveSeatCell(seat, roomType) }))
    .sort((a, b) => a.gridRow - b.gridRow || a.gridColumn - b.gridColumn);

  // Bước 2: Gom các ô liền nhau thành dãy
  const blocks: Array<typeof open> = [];
  for (const cell of open) {
    const block = blocks.at(-1);
    const previous = block?.at(-1);
    if (
      block &&
      previous?.gridRow === cell.gridRow &&
      previous.gridColumn + 1 === cell.gridColumn
    ) {
      block.push(cell);
    } else {
      blocks.push([cell]);
    }
  }

  // Bước 3: Trong dãy có ghế được chọn và còn từ hai ghế trống, không ghế trống nào được đứng một mình
  return blocks.flatMap((block) => {
    const isSelected = (index: number) =>
      index < 0 ||
      index >= block.length ||
      selectedIds.has(block[index].seat.id);
    const freeCount = block.filter(
      ({ seat }) => !selectedIds.has(seat.id),
    ).length;
    if (freeCount === block.length || freeCount < 2) {
      return [];
    }
    return block
      .filter(
        ({ seat }, index) =>
          !selectedIds.has(seat.id) &&
          isSelected(index - 1) &&
          isSelected(index + 1),
      )
      .map(({ seat }) => `${seat.row}${seat.number}`);
  });
}
