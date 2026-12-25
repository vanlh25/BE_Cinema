import {
  ERoomType,
  ESeatStatus,
  ESeatType,
} from '../../cinema/enums/cinema.enum';
import { findSingleSeatGaps } from './seat-gap';

/**
 * Vẽ một hàng ghế bằng ký tự: "." trống, "x" đã bán, "S" đang chọn, "m" bảo trì, "_" lối đi, "C" ghế đôi trống.
 */
function gapsOf(layout: string): string[] {
  const taken = new Set<number>();
  const selected = new Set<number>();
  let column = 1;
  let number = 0;
  const seats = [...layout].flatMap((mark) => {
    const gridColumn = column;
    column += mark === 'C' ? 2 : 1;
    if (mark === '_') return [];
    number += 1;
    if (mark === 'x') taken.add(number);
    if (mark === 'S') selected.add(number);
    return [
      {
        id: number,
        row: 'A',
        number,
        gridRow: 1,
        gridColumn,
        seatType: mark === 'C' ? ESeatType.COUPLE : ESeatType.STANDARD,
        status: mark === 'm' ? ESeatStatus.MAINTENANCE : ESeatStatus.EMPTY,
      },
    ];
  });
  return findSingleSeatGaps(seats, ERoomType.STANDARD, taken, selected);
}

describe('findSingleSeatGaps', () => {
  it.each([
    ['sát tường', '.SS..', ['A1']],
    ['giữa hai nhóm đang chọn', 'S.S..', ['A2']],
    ['sát ghế đã bán', 'x.S..', ['A2']],
    ['sát ghế bảo trì', 'm.S..', ['A2']],
    ['sát lối đi', '...S._....', ['A5']],
    ['sát ghế đôi', 'C.S..', ['A2']],
    ['hai đầu cùng lúc', '.SS.', ['A1', 'A4']],
  ])('báo ghế lẻ %s', (_label, layout, expected) => {
    expect(gapsOf(layout)).toEqual(expected);
  });

  it.each([
    ['chọn từ đầu dãy', 'SS...'],
    ['chừa hai ghế mỗi bên', '..S..'],
    ['chọn hết dãy', 'xSSx'],
    ['dãy chỉ thừa đúng một ghế', 'x.SSx'],
    ['ghế lẻ đã có sẵn ở dãy khác', 'x.x_SS..'],
    ['ghế đôi không bao giờ là ghế lẻ', 'CSS'],
    ['chưa chọn gì', 'x.x.x'],
  ])('cho phép %s', (_label, layout) => {
    expect(gapsOf(layout)).toEqual([]);
  });
});
