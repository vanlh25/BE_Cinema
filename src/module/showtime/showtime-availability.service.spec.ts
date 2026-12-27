import { DataSource } from 'typeorm';
import { ERoomType } from '../cinema/enums/cinema.enum';
import { EMovieFormat } from '../movie/enums/movie.enum';
import { PricingService } from '../pricing/pricing.service';
import { IPriceRules } from '../pricing/utils/seat-price';
import { EDayType } from '../ticket/enums/ticket.enum';
import { Showtime } from './entities/showtime.entity';
import { ShowtimeAvailabilityService } from './showtime-availability.service';

describe('ShowtimeAvailabilityService', () => {
  const query = jest.fn();
  const pricingService = new PricingService({} as DataSource);
  const service = new ShowtimeAvailabilityService(
    { query } as unknown as DataSource,
    pricingService,
  );

  const showtime = (id: number, startTime: string): Showtime =>
    ({
      id,
      roomId: 7,
      publicStartTime: new Date(startTime),
      format: EMovieFormat.FORMAT_2D,
      room: { roomType: ERoomType.STANDARD },
    }) as unknown as Showtime;

  const usePrices = (prices: object[]) =>
    jest.spyOn(pricingService, 'loadRules').mockResolvedValue({
      prices,
      settings: {
        vipSeatSurcharge: 20000,
        coupleSeatSurcharge: 0,
        format3dSurcharge: 0,
        holidaySurcharge: 0,
        studentDiscount: 0,
        childDiscount: 0,
      },
      timeSlots: [],
      holidays: new Set(),
    } as unknown as IPriceRules);

  beforeEach(() => {
    jest.clearAllMocks();
    usePrices([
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
      .mockResolvedValueOnce([
        { id: 7, seatType: 'STANDARD', count: '40' },
        { id: 7, seatType: 'VIP', count: '18' },
      ])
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
    // Phòng có cả ghế VIP nên khách thấy giá thấp nhất và cao nhất
    expect(weekend.maxPrice).toBe(130000);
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
    usePrices([]);
    const [item] = await service.attach([showtime(1, '2027-01-08T10:00:00Z')]);
    expect(item.price).toBeNull();
  });
});
