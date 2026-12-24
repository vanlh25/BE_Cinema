import { ERoomType, ESeatType } from '../../cinema/enums/cinema.enum';
import { EAgeRating, EMovieFormat } from '../../movie/enums/movie.enum';
import { TicketPrice } from '../../ticket/entities/ticket-price.entity';
import { EDayType } from '../../ticket/enums/ticket.enum';
import { PriceSettings } from '../entities/price-settings.entity';
import { PriceTimeSlot } from '../entities/price-time-slot.entity';
import { EAudienceType } from '../enums/pricing.enum';

export interface IPriceRules {
  prices: TicketPrice[];
  settings: Omit<PriceSettings, 'id' | 'updatedAt'>;
  timeSlots: Array<Pick<PriceTimeSlot, 'startTime' | 'amount'>>;
  // Các ngày lễ dạng YYYY-MM-DD theo lịch Việt Nam
  holidays: Set<string>;
}

export interface IShowtimePricing {
  roomType: ERoomType;
  format: EMovieFormat;
  startTime: Date;
}

const PEOPLE_PER_COUPLE_SEAT = 2;

const vietnamParts = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Ho_Chi_Minh',
  weekday: 'short',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const SATURDAY = 6;

/** Ngày, giờ và thứ (1 là thứ Hai, 7 là Chủ nhật) của một mốc thời gian theo lịch Việt Nam. */
export function toVietnamClock(value: Date): {
  date: string;
  time: string;
  weekday: number;
  isWeekend: boolean;
} {
  const parts = Object.fromEntries(
    vietnamParts.formatToParts(value).map((part) => [part.type, part.value]),
  );
  const weekday = WEEKDAYS.indexOf(parts.weekday) + 1;
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    time: `${parts.hour}:${parts.minute}`,
    weekday,
    isWeekend: weekday >= SATURDAY,
  };
}

/** Dòng giá gốc của suất; ngày lễ dùng giá cuối tuần. Trả null khi quản lý chưa cài giá. */
export function findBasePrice(
  rules: IPriceRules,
  showtime: IShowtimePricing,
): TicketPrice | null {
  const clock = toVietnamClock(showtime.startTime);
  const dayType =
    clock.isWeekend || rules.holidays.has(clock.date)
      ? EDayType.WEEKEND
      : EDayType.WEEKDAY;
  return (
    rules.prices.find(
      (item) => item.roomType === showtime.roomType && item.dayType === dayType,
    ) ?? null
  );
}

/**
 * Giá của một ghế: giá gốc theo phòng và ngày, cộng loại ghế, khung giờ, 3D, ngày lễ, trừ mức giảm theo đối tượng.
 * Khoản cộng theo suất tính cho từng người, nên ghế đôi nhân hai.
 *
 * @param base Dòng giá gốc từ findBasePrice
 * @returns Giá bằng đồng, không bao giờ âm
 */
export function calculateSeatPrice(
  rules: IPriceRules,
  showtime: IShowtimePricing,
  base: Pick<TicketPrice, 'price'>,
  seatType: ESeatType,
  audience: EAudienceType,
): number {
  const { settings } = rules;
  const clock = toVietnamClock(showtime.startTime);

  // Khung áp dụng là khung bắt đầu gần nhất trước giờ chiếu
  const slotAmount =
    [...rules.timeSlots]
      .sort((a, b) => b.startTime.localeCompare(a.startTime))
      .find((slot) => slot.startTime <= clock.time)?.amount ?? 0;
  // Giá phòng IMAX đã gồm định dạng nên chỉ 3D mới cộng
  const perPersonExtra =
    slotAmount +
    (showtime.format === EMovieFormat.FORMAT_3D
      ? settings.format3dSurcharge
      : 0) +
    (rules.holidays.has(clock.date) ? settings.holidaySurcharge : 0);

  // Giá gốc của phòng ghế đôi đã là giá cho hai người
  const isCoupleRoom = showtime.roomType === ERoomType.COUPLE;
  const isForTwo = isCoupleRoom || seatType === ESeatType.COUPLE;
  let price = base.price;
  if (seatType === ESeatType.COUPLE && !isCoupleRoom) {
    price = base.price * PEOPLE_PER_COUPLE_SEAT + settings.coupleSeatSurcharge;
  } else if (
    seatType === ESeatType.VIP &&
    showtime.roomType !== ERoomType.VIP
  ) {
    price += settings.vipSeatSurcharge;
  }
  price += perPersonExtra * (isForTwo ? PEOPLE_PER_COUPLE_SEAT : 1);

  // Ghế đôi bán cho hai người nên không xác định được ai là học sinh hay trẻ em
  if (!isForTwo) {
    if (audience === EAudienceType.STUDENT) price -= settings.studentDiscount;
    if (audience === EAudienceType.CHILD) price -= settings.childDiscount;
  }
  return Math.max(price, 0);
}

/** Phim T13 trở lên không bán vé trẻ em, vì trẻ em ở đây là người dưới 13 tuổi. */
export function canSellChildTicket(ageRating: EAgeRating): boolean {
  return ageRating === EAgeRating.P || ageRating === EAgeRating.K;
}
