import { DataSource } from 'typeorm';
import { ERoomType } from '../cinema/enums/cinema.enum';
import { EDayType } from '../ticket/enums/ticket.enum';
import { Showtime } from './entities/showtime.entity';
import { ShowtimeAvailabilityService } from './showtime-availability.service';

describe('ShowtimeAvailabilityService', () => {
  const query = jest.fn();
  const find = jest.fn();
  const service = new ShowtimeAvailabilityService({
    query,
    getRepository: () => ({ find }),
  } as unknown as DataSource);

  const showtime = (id: number, startTime: string): Showtime =>
    ({
      id,
      roomId: 7,
      publicStartTime: new Date(startTime),
      room: { roomType: ERoomType.STANDARD },
    }) as unknown as Showtime;

  beforeEach(() => {
    jest.clearAllMocks();
    find.mockResolvedValue([
      {
        roomType: ERoomType.STANDARD,
        dayType: EDayType.WEEKDAY,
        price: 90000,
      },
      {
        roomType: ERoomType.STANDARD,
        dayType: EDayType.WEEKEND,
        price: 110000,
      },
    ]);
    query
      .mockResolvedValueOnce([{ id: 7, count: '58' }])
      .mockResolvedValueOnce([{ id: 1, count: '8' }]);
  });

  it('tính giá cuối tuần theo ngày Việt Nam, không theo ngày UTC', async () => {
    // 18:00 UTC thứ Sáu là 01:00 sáng thứ Bảy ở Việt Nam
    const [weekday, weekend] = await service.attach([
      showtime(1, '2027-01-08T10:00:00Z'),
      showtime(2, '2027-01-08T18:00:00Z'),
    ]);
    expect(weekday.price).toBe(90000);
    expect(weekend.price).toBe(110000);
  });

  it('trừ ghế đã bán hoặc đang giữ khỏi số ghế dùng được', async () => {
    const [sold, untouched] = await service.attach([
      showtime(1, '2027-01-08T10:00:00Z'),
      showtime(2, '2027-01-08T12:00:00Z'),
    ]);
    expect(sold.seatsLeft).toBe(50);
    expect(untouched.seatsLeft).toBe(58);
    expect(query).toHaveBeenCalledTimes(2);
  });

  it('để giá trống khi loại phòng chưa được cài giá', async () => {
    find.mockResolvedValue([]);
    const [item] = await service.attach([showtime(1, '2027-01-08T10:00:00Z')]);
    expect(item.price).toBeNull();
  });
});
