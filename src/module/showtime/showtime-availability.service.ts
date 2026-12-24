import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { ESeatHoldStatus } from '../booking/enums/booking.enum';
import { ERoomType, ESeatStatus, ESeatType } from '../cinema/enums/cinema.enum';
import { resolveSeatType } from '../cinema/utils/seat-layout';
import { PricingService } from '../pricing/pricing.service';
import { Showtime } from './entities/showtime.entity';

export type ScheduledShowtime = Showtime & {
  // Giá người lớn của ghế rẻ nhất, trống khi quản lý chưa cài giá
  price: number | null;
  // Giá người lớn của ghế đắt nhất; bằng price khi phòng chỉ có một mức giá
  maxPrice: number | null;
  seatsLeft: number;
};

interface IRawCount {
  id: number;
  count: string;
}

interface IRawSeatCount extends IRawCount {
  seatType: ESeatType;
}

/** Bổ sung giá vé và số ghế còn cho lịch chiếu công khai. */
@Injectable()
export class ShowtimeAvailabilityService {
  constructor(
    @InjectDataSource()
    private readonly dataSource: DataSource,
    private readonly pricingService: PricingService,
  ) {}

  /**
   * Gắn giá và ghế còn cho cả danh sách bằng vài truy vấn gom nhóm, không truy vấn từng suất.
   *
   * @param showtimes Các suất đã nạp kèm phòng
   */
  async attach(showtimes: Showtime[]): Promise<ScheduledShowtime[]> {
    if (showtimes.length === 0) {
      return [];
    }
    const roomIds = [...new Set(showtimes.map((item) => item.roomId))];
    const [rules, usableSeats, takenSeats] = await Promise.all([
      this.pricingService.loadRules(),
      // Ghế bảo trì không bán nên không tính vào số ghế còn
      this.dataSource.query<IRawSeatCount[]>(
        `SELECT "roomId" AS "id", "seatType", COUNT(*) AS "count" FROM "seats"
         WHERE "roomId" = ANY($1) AND "status" = $2 GROUP BY "roomId", "seatType"`,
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

    const takenByShowtime = new Map(
      // PostgreSQL trả kết quả COUNT dạng chuỗi
      takenSeats.map((row) => [Number(row.id), Number(row.count)]),
    );
    return showtimes.map((item) => {
      const roomSeats = usableSeats.filter(
        (row) => Number(row.id) === item.roomId,
      );
      const usableCount = roomSeats.reduce(
        (sum, row) => sum + Number(row.count),
        0,
      );
      const adultPrices = this.pricingService
        .listSeatPrices(
          rules,
          {
            roomType: item.room.roomType,
            format: item.format,
            startTime: new Date(item.publicStartTime),
          },
          this.seatTypesOf(roomSeats, item.room.roomType),
          true,
        )
        .map((price) => price.adult);
      return Object.assign(item, {
        price: adultPrices.length > 0 ? Math.min(...adultPrices) : null,
        maxPrice: adultPrices.length > 0 ? Math.max(...adultPrices) : null,
        seatsLeft: Math.max(
          usableCount - (takenByShowtime.get(item.id) ?? 0),
          0,
        ),
      });
    });
  }

  /** Các loại ghế đang bán; phòng chưa có ghế nào vẫn cần một loại để biết đã cài giá hay chưa. */
  private seatTypesOf(rows: IRawSeatCount[], roomType: ERoomType): ESeatType[] {
    const seatTypes = rows.map((row) => resolveSeatType(row, roomType));
    return seatTypes.length > 0
      ? seatTypes
      : [resolveSeatType({ seatType: ESeatType.STANDARD }, roomType)];
  }
}
