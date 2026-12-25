import { DataSource } from 'typeorm';
import { LayoutSeatDto } from './dto/room-layout.dto';
import { Room } from './entities/room.entity';
import { ERoomType, ESeatStatus, ESeatType } from './enums/cinema.enum';
import { RoomLayoutService } from './room-layout.service';
import { buildTemplateSeats } from './utils/seat-layout';

describe('RoomLayoutService', () => {
  let room: Record<string, unknown>;
  let seats: Array<Record<string, unknown>>;
  let usage: Array<{ id: number; isUsed: boolean; isLocked: boolean }>;
  const save = jest.fn((_entity: unknown, data: unknown) =>
    Promise.resolve(data),
  );
  const insert = jest.fn();
  const remove = jest.fn();
  const manager = {
    findOne: () => Promise.resolve(room),
    find: () => Promise.resolve(seats),
    query: (sql: string) =>
      Promise.resolve(sql.includes('EXISTS') ? usage : []),
    create: (_entity: unknown, data: unknown) => data,
    save,
    insert,
    delete: remove,
  };
  const service = new RoomLayoutService({
    manager,
    transaction: (run: (m: unknown) => unknown) => run(manager),
  } as unknown as DataSource);

  const seat = (number: number, extra: Partial<LayoutSeatDto> = {}) => ({
    id: number,
    row: 'A',
    number,
    seatType: ESeatType.STANDARD,
    gridRow: 1,
    gridColumn: number,
    ...extra,
  });
  const update = (items: LayoutSeatDto[]) =>
    service.updateLayout(1, { seats: items });
  const withCode = (code: string) => ({ response: { error: { code } } });

  beforeEach(() => {
    jest.clearAllMocks();
    room = { id: 1, roomType: ERoomType.STANDARD };
    seats = [1, 2, 3].map((number) => ({
      ...seat(number),
      status: ESeatStatus.EMPTY,
      removedAt: null,
    }));
    usage = [
      { id: 1, isUsed: true, isLocked: true },
      { id: 2, isUsed: true, isLocked: false },
      { id: 3, isUsed: false, isLocked: false },
    ];
  });

  it('dời ghế để chừa lối đi mà không đụng tên ghế có khách', async () => {
    await update([
      seat(1),
      seat(2, { gridColumn: 3 }),
      seat(3, { gridColumn: 4 }),
    ]);
    expect(remove).not.toHaveBeenCalled();
    expect(insert).not.toHaveBeenCalled();
    expect(room).toMatchObject({ totalSeats: 3, rows: 1, columns: 4 });
  });

  it.each([
    ['gỡ', [seat(2), seat(3)]],
    ['đổi loại', [seat(1, { seatType: ESeatType.VIP }), seat(2), seat(3)]],
  ])('không cho %s ghế đang có khách sắp xem', async (_label, items) => {
    await expect(update(items)).rejects.toMatchObject(withCode('SEAT_IN_USE'));
  });

  it('không cho đổi tên ghế từng bán vé', async () => {
    await expect(
      update([seat(1), seat(2, { number: 9 }), seat(3)]),
    ).rejects.toMatchObject(withCode('SEAT_RENAME_NOT_ALLOWED'));
  });

  it('ẩn ghế từng bán, xóa hẳn ghế chưa ai dùng', async () => {
    await update([seat(1)]);
    expect(seats[1]).toMatchObject({
      removedAt: expect.any(Date),
      status: ESeatStatus.MAINTENANCE,
    });
    expect(remove).toHaveBeenCalledTimes(1);
  });

  it('thêm lại ghế trùng tên thì mở lại ghế đã ẩn thay vì tạo dòng mới', async () => {
    seats[1].removedAt = new Date();
    seats[1].status = ESeatStatus.MAINTENANCE;
    await update([seat(1), seat(2, { id: undefined }), seat(3)]);
    expect(seats[1]).toMatchObject({
      removedAt: null,
      status: ESeatStatus.EMPTY,
    });
    expect(insert).not.toHaveBeenCalled();
  });

  it.each([
    ['hai ghế cùng ô', [seat(1), seat(2, { gridColumn: 1 })]],
    [
      'ghế đôi đè lên ghế bên phải',
      [seat(1, { seatType: ESeatType.COUPLE }), seat(2)],
    ],
    ['trùng tên', [seat(1), seat(1, { id: undefined, gridColumn: 5 })]],
    ['một hàng hai chữ cái', [seat(1), seat(2, { row: 'B' })]],
  ])('từ chối sơ đồ có %s', async (_label, items) => {
    await expect(update(items)).rejects.toMatchObject(
      withCode('INVALID_LAYOUT'),
    );
  });

  it('phòng VIP không nhận ghế thường vì giá gốc là giá ghế VIP', async () => {
    room.roomType = ERoomType.VIP;
    await expect(update([seat(1)])).rejects.toMatchObject(
      withCode('INVALID_LAYOUT'),
    );
  });

  it('sơ đồ mẫu có lối đi giữa và hàng giữa là ghế VIP', () => {
    const template = buildTemplateSeats({
      roomType: ERoomType.STANDARD,
      rows: 8,
      columns: 10,
    } as Room);
    expect(template).toHaveLength(80);
    const vipRows = new Set(
      template
        .filter((item) => item.seatType === ESeatType.VIP)
        .map((item) => item.row),
    );
    expect([...vipRows]).toEqual(['D', 'E', 'F']);
    const firstRow = template.filter((item) => item.row === 'A');
    expect(firstRow.map((item) => item.gridColumn)).toEqual([
      1, 2, 3, 4, 5, 7, 8, 9, 10, 11,
    ]);
  });
});
