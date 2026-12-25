import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { ESeatHoldStatus } from '../booking/enums/booking.enum';
import { ERoomType, ESeatStatus } from '../cinema/enums/cinema.enum';
import { TicketPrice } from '../ticket/entities/ticket-price.entity';
import { EDayType } from '../ticket/enums/ticket.enum';
import { Showtime } from './entities/showtime.entity';

export type ScheduledShowtime = Showtime & {
  // Trống khi quản lý chưa cài giá cho loại phòng và ngày này
  price: number | null;
  seatsLeft: number;
};

interface IRawCount {
  id: number;
  count: string;
}

const VIETNAM_WEEKDAY = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Asia/Ho_Chi_Minh',
  weekday: 'short',
});

/** Bổ sung giá vé và số ghế còn cho lịch chiếu công khai. */
@Injectable()
export class ShowtimeAvailabilityService {
  constructor(
    @InjectDataSource()
    private readonly dataSource: DataSource,
  ) {}

  /**
   * Gắn giá và ghế còn cho cả danh sách bằng ba truy vấn gom nhóm, không truy vấn từng suất.
   *
   * @param showtimes Các suất đã nạp kèm phòng
   */
  async attach(showtimes: Showtime[]): Promise<ScheduledShowtime[]> {
    if (showtimes.length === 0) {
      return [];
    }
    const roomIds = [...new Set(showtimes.map((item) => item.roomId))];
    const [prices, usableSeats, takenSeats] = await Promise.all([
      this.dataSource.getRepository(TicketPrice).find(),
      // Ghế bảo trì không bán nên không tính vào số ghế còn
      this.dataSource.query<IRawCount[]>(
        `SELECT "roomId" AS "id", COUNT(*) AS "count" FROM "seats"
         WHERE "roomId" = ANY($1) AND "status" = $2 GROUP BY "roomId"`,
        [roomIds, ESeatStatus.EMPTY],
      ),
      // Ghế đã đặt và ghế người khác đang giữ còn hạn đều chưa mua được
      this.dataSource.query<IRawCount[]>(
        `SELECT "showtimeId" AS "id", COUNT(*) AS "count" FROM "seat_holds"
         WHERE "showtimeId" = ANY($1)
           AND ("status" = $2 OR ("status" = $3 AND "expiredAt" > now()))
         GROUP BY "showtimeId"`,
        [
          showtimes.map((item) => item.id),
          ESeatHoldStatus.CONFIRMED,
          ESeatHoldStatus.HOLDING,
        ],
      ),
    ]);

    const priceByKey = new Map(
      prices.map((item) => [`${item.roomType}:${item.dayType}`, item.price]),
    );
    const usableByRoom = this.toCountMap(usableSeats);
    const takenByShowtime = this.toCountMap(takenSeats);
    return showtimes.map((item) =>
      Object.assign(item, {
        price:
          priceByKey.get(
            this.priceKey(item.room.roomType, item.publicStartTime),
          ) ?? null,
        seatsLeft: Math.max(
          (usableByRoom.get(item.roomId) ?? 0) -
            (takenByShowtime.get(item.id) ?? 0),
          0,
        ),
      }),
    );
  }

  private priceKey(roomType: ERoomType, startTime: Date): string {
    const weekday = VIETNAM_WEEKDAY.format(startTime);
    const isWeekend = weekday === 'Sat' || weekday === 'Sun';
    return `${roomType}:${isWeekend ? EDayType.WEEKEND : EDayType.WEEKDAY}`;
  }

  // PostgreSQL trả kết quả COUNT dạng chuỗi
  private toCountMap(rows: IRawCount[]): Map<number, number> {
    return new Map(rows.map((row) => [Number(row.id), Number(row.count)]));
  }
}
