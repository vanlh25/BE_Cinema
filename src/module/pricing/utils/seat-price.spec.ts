import { ERoomType, ESeatType } from '../../cinema/enums/cinema.enum';
import { EAgeRating, EMovieFormat } from '../../movie/enums/movie.enum';
import { TicketPrice } from '../../ticket/entities/ticket-price.entity';
import { EDayType } from '../../ticket/enums/ticket.enum';
import { EAudienceType } from '../enums/pricing.enum';
import {
  calculateSeatPrice,
  canSellChildTicket,
  findBasePrice,
  IPriceRules,
} from './seat-price';

describe('seat price', () => {
  const row = (
    id: number,
    roomType: ERoomType,
    dayType: EDayType,
    price: number,
  ) => ({ id, roomType, dayType, price }) as TicketPrice;
  const rules: IPriceRules = {
    prices: [
      row(1, ERoomType.STANDARD, EDayType.WEEKDAY, 85000),
      row(2, ERoomType.STANDARD, EDayType.WEEKEND, 105000),
      row(3, ERoomType.VIP, EDayType.WEEKDAY, 125000),
      row(5, ERoomType.IMAX, EDayType.WEEKDAY, 165000),
      row(7, ERoomType.COUPLE, EDayType.WEEKDAY, 190000),
    ],
    settings: {
      vipSeatSurcharge: 20000,
      coupleSeatSurcharge: 25000,
      format3dSurcharge: 15000,
      holidaySurcharge: 30000,
      studentDiscount: 20000,
      childDiscount: 35000,
    },
    timeSlots: [
      { startTime: '17:00', amount: 10000 },
      { startTime: '00:00', amount: -10000 },
      { startTime: '12:00', amount: 0 },
    ],
    holidays: new Set(['2027-01-01']),
  };

  // Thứ Hai 04/01/2027 theo giờ Việt Nam
  const at = (time: string, date = '2027-01-04') =>
    new Date(`${date}T${time}:00+07:00`);
  const price = (
    options: Partial<{
      roomType: ERoomType;
      format: EMovieFormat;
      startTime: Date;
      seatType: ESeatType;
      audience: EAudienceType;
    }> = {},
  ) => {
    const showtime = {
      roomType: options.roomType ?? ERoomType.STANDARD,
      format: options.format ?? EMovieFormat.FORMAT_2D,
      startTime: options.startTime ?? at('14:00'),
    };
    const base = findBasePrice(rules, showtime);
    return calculateSeatPrice(
      rules,
      showtime,
      base!,
      options.seatType ?? ESeatType.STANDARD,
      options.audience ?? EAudienceType.ADULT,
    );
  };

  it.each([
    ['11:59', 75000],
    ['12:00', 85000],
    ['16:59', 85000],
    ['17:00', 95000],
  ])('uses the slot that has started at %s', (time, expected) => {
    expect(price({ startTime: at(time) })).toBe(expected);
  });

  it('charges a holiday as a weekend plus the holiday surcharge', () => {
    // 01/01/2027 là thứ Sáu
    expect(price({ startTime: at('14:00', '2027-01-01') })).toBe(135000);
    expect(price({ startTime: at('14:00', '2027-01-02') })).toBe(105000);
  });

  it('decides the day in Vietnam time', () => {
    // 17:30 UTC ngày 31/12 đã là 00:30 ngày 01/01 ở Việt Nam
    expect(price({ startTime: new Date('2026-12-31T17:30:00Z') })).toBe(125000);
  });

  it('adds the VIP seat surcharge only outside VIP rooms', () => {
    expect(price({ seatType: ESeatType.VIP })).toBe(105000);
    expect(price({ roomType: ERoomType.VIP, seatType: ESeatType.VIP })).toBe(
      125000,
    );
  });

  it('charges 3D but not IMAX, whose base price already covers it', () => {
    expect(price({ format: EMovieFormat.FORMAT_3D })).toBe(100000);
    expect(price({ roomType: ERoomType.IMAX, format: EMovieFormat.IMAX })).toBe(
      165000,
    );
  });

  it('prices a couple seat for two people', () => {
    // 2 × 85.000 + 25.000, suất tối cộng thêm 2 × 10.000
    expect(price({ seatType: ESeatType.COUPLE })).toBe(195000);
    expect(price({ seatType: ESeatType.COUPLE, startTime: at('18:00') })).toBe(
      215000,
    );
    // Giá gốc phòng ghế đôi đã là giá hai người nên không nhân hai lần nữa
    expect(
      price({
        roomType: ERoomType.COUPLE,
        seatType: ESeatType.COUPLE,
        startTime: at('18:00'),
      }),
    ).toBe(210000);
  });

  it('discounts students and children on single seats only', () => {
    expect(price({ audience: EAudienceType.STUDENT })).toBe(65000);
    expect(price({ audience: EAudienceType.CHILD })).toBe(50000);
    expect(
      price({ seatType: ESeatType.COUPLE, audience: EAudienceType.STUDENT }),
    ).toBe(195000);
  });

  it('has no base price when the room type is not configured', () => {
    expect(
      findBasePrice(rules, {
        roomType: ERoomType.VIP,
        format: EMovieFormat.FORMAT_2D,
        startTime: at('14:00', '2027-01-02'),
      }),
    ).toBeNull();
  });

  it('sells child tickets for P and K movies only', () => {
    const allowed = Object.values(EAgeRating).filter(canSellChildTicket);
    expect(allowed).toEqual([EAgeRating.P, EAgeRating.K]);
  });
});
