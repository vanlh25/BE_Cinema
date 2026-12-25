import { HttpStatus, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Workbook, Worksheet } from 'exceljs';
import { Repository, SelectQueryBuilder } from 'typeorm';
import { ApiResponse } from '../../core/dto/ApiResponse.dto';
import { CustomException } from '../../core/exceptions/custom.exception';
import { Booking } from '../booking/entities/booking.entity';
import { EBookingStatus } from '../booking/enums/booking.enum';
import { EPaymentMethod } from '../payment/enums/payment.enum';
import { startOfVietnamDay } from '../showtime/utils/vietnam-day';
import { GetSalesReportQueryDto } from './dto/statistics-query.dto';

export interface ICinemaSales {
  cinemaId: number;
  cinemaName: string;
  orders: number;
  tickets: number;
  // Tiền bắp nước theo giá bán, chưa trừ mã giảm giá và điểm
  concessionAmount: number;
  // Tiền khách thật sự trả
  revenue: number;
}

export interface IConcessionSales {
  productId: number;
  productName: string;
  quantity: number;
  amount: number;
}

export interface IPaymentMethodSales {
  // null là đơn không phải trả tiền
  method: EPaymentMethod | null;
  orders: number;
  revenue: number;
}

export interface ISalesReport {
  startDate: string;
  endDate: string;
  totals: Omit<ICinemaSales, 'cinemaId' | 'cinemaName'>;
  cinemas: ICinemaSales[];
  concessions: IConcessionSales[];
  paymentMethods: IPaymentMethodSales[];
}

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_REPORT_DAYS = 366;
const PAID_AT = 'COALESCE(payment.paymentDate, booking.createdAt)';
const MONEY_FORMAT = '#,##0';

const METHOD_NAMES: Record<EPaymentMethod, string> = {
  [EPaymentMethod.CASH]: 'Tiền mặt',
  [EPaymentMethod.BANK_TRANSFER]: 'Chuyển khoản tại quầy',
  [EPaymentMethod.CARD]: 'Quẹt thẻ tại quầy',
  [EPaymentMethod.MOMO]: 'MoMo',
  [EPaymentMethod.VNPAY]: 'VNPay',
  [EPaymentMethod.PAYPAL]: 'PayPal',
  [EPaymentMethod.STRIPE]: 'Thẻ quốc tế (Stripe)',
};

/** Báo cáo bán hàng theo rạp, bắp nước và cách thanh toán, tính theo ngày khách trả tiền. */
@Injectable()
export class SalesReportService {
  constructor(
    @InjectRepository(Booking)
    private readonly bookingRepository: Repository<Booking>,
  ) {}

  /**
   * Tổng hợp các đơn đã trả tiền trong khoảng ngày; đơn đã hoàn tiền không tính.
   *
   * @throws CustomException (400) Khi khoảng ngày sai hoặc dài hơn một năm
   */
  async getReport(
    query: GetSalesReportQueryDto,
  ): Promise<ApiResponse<ISalesReport>> {
    return new ApiResponse(
      true,
      'Lấy báo cáo bán hàng thành công',
      await this.buildReport(query),
    );
  }

  /** Cùng số liệu với getReport, mỗi phần một trang tính. */
  async exportReport(query: GetSalesReportQueryDto): Promise<Buffer> {
    const report = await this.buildReport(query);
    const workbook = new Workbook();
    const period = `Từ ${this.toDisplayDate(report.startDate)} đến ${this.toDisplayDate(report.endDate)}`;

    this.addSheet(
      workbook,
      'Theo rạp',
      period,
      ['Rạp', 'Số đơn', 'Số vé', 'Tiền bắp nước', 'Doanh thu'],
      [
        ...report.cinemas.map((row) => [
          row.cinemaName,
          row.orders,
          row.tickets,
          row.concessionAmount,
          row.revenue,
        ]),
        [
          'Tổng cộng',
          report.totals.orders,
          report.totals.tickets,
          report.totals.concessionAmount,
          report.totals.revenue,
        ],
      ],
    ).lastRow!.font = { bold: true };
    this.addSheet(
      workbook,
      'Bắp nước',
      period,
      ['Sản phẩm', 'Số lượng', 'Thành tiền'],
      report.concessions.map((row) => [
        row.productName,
        row.quantity,
        row.amount,
      ]),
    );
    this.addSheet(
      workbook,
      'Cách thanh toán',
      period,
      ['Cách thanh toán', 'Số đơn', 'Doanh thu'],
      report.paymentMethods.map((row) => [
        row.method ? METHOD_NAMES[row.method] : 'Không phải trả tiền',
        row.orders,
        row.revenue,
      ]),
    );
    return Buffer.from(await workbook.xlsx.writeBuffer());
  }

  private async buildReport({
    startDate,
    endDate,
    cinemaId,
  }: GetSalesReportQueryDto): Promise<ISalesReport> {
    const from = startOfVietnamDay(startDate);
    const to = new Date(startOfVietnamDay(endDate).getTime() + DAY_MS);
    const days = (to.getTime() - from.getTime()) / DAY_MS;
    if (days < 1 || days > MAX_REPORT_DAYS) {
      throw new CustomException(
        HttpStatus.BAD_REQUEST,
        'INVALID_DATE_RANGE',
        days < 1
          ? 'Ngày bắt đầu không được sau ngày kết thúc'
          : 'Báo cáo chỉ xem được tối đa một năm mỗi lần',
      );
    }

    const paidOrders = (): SelectQueryBuilder<Booking> => {
      const qb = this.bookingRepository
        .createQueryBuilder('booking')
        .innerJoin('booking.showtime', 'showtime')
        .innerJoin('showtime.room', 'room')
        .leftJoin('booking.payment', 'payment')
        .where('booking.status = :paid', { paid: EBookingStatus.PAID })
        .andWhere(`${PAID_AT} >= :from AND ${PAID_AT} < :to`, { from, to });
      return cinemaId
        ? qb.andWhere('room.cinemaId = :cinemaId', { cinemaId })
        : qb;
    };

    const [cinemas, concessions, paymentMethods] = await Promise.all([
      // Vé và bắp nước cộng bằng truy vấn con để không nhân tổng tiền của đơn lên
      paidOrders()
        .innerJoin('room.cinema', 'cinema')
        .select('cinema.id', 'cinemaId')
        .addSelect('cinema.name', 'cinemaName')
        .addSelect('COUNT(*)', 'orders')
        .addSelect('SUM(booking.totalAmount)', 'revenue')
        .addSelect(
          `SUM((SELECT COUNT(*) FROM "tickets" t WHERE t."bookingId" = booking.id AND t."status" <> 'CANCELLED'))`,
          'tickets',
        )
        .addSelect(
          `SUM((SELECT COALESCE(SUM(bc."subtotal"), 0) FROM "booking_concessions" bc WHERE bc."bookingId" = booking.id))`,
          'concessionAmount',
        )
        .groupBy('cinema.id')
        .addGroupBy('cinema.name')
        .orderBy('SUM(booking.totalAmount)', 'DESC')
        .getRawMany<Record<keyof ICinemaSales, string>>(),
      paidOrders()
        .innerJoin('booking.bookingConcessions', 'item')
        .innerJoin('item.product', 'product')
        .select('product.id', 'productId')
        .addSelect('product.name', 'productName')
        .addSelect('SUM(item.quantity)', 'quantity')
        .addSelect('SUM(item.subtotal)', 'amount')
        .groupBy('product.id')
        .addGroupBy('product.name')
        .orderBy('SUM(item.quantity)', 'DESC')
        .getRawMany<Record<keyof IConcessionSales, string>>(),
      paidOrders()
        .select(
          'CASE WHEN booking.totalAmount > 0 THEN payment.method END',
          'method',
        )
        .addSelect('COUNT(*)', 'orders')
        .addSelect('SUM(booking.totalAmount)', 'revenue')
        .groupBy('1')
        .orderBy('SUM(booking.totalAmount)', 'DESC')
        .getRawMany<{
          method: EPaymentMethod | null;
          orders: string;
          revenue: string;
        }>(),
    ]);

    const cinemaSales = cinemas.map((row) => ({
      cinemaId: Number(row.cinemaId),
      cinemaName: row.cinemaName,
      orders: Number(row.orders),
      tickets: Number(row.tickets),
      concessionAmount: Number(row.concessionAmount),
      revenue: Number(row.revenue),
    }));
    const sum = (key: 'orders' | 'tickets' | 'concessionAmount' | 'revenue') =>
      cinemaSales.reduce((total, row) => total + row[key], 0);
    return {
      startDate: startDate.slice(0, 10),
      endDate: endDate.slice(0, 10),
      totals: {
        orders: sum('orders'),
        tickets: sum('tickets'),
        concessionAmount: sum('concessionAmount'),
        revenue: sum('revenue'),
      },
      cinemas: cinemaSales,
      concessions: concessions.map((row) => ({
        productId: Number(row.productId),
        productName: row.productName,
        quantity: Number(row.quantity),
        amount: Number(row.amount),
      })),
      paymentMethods: paymentMethods.map((row) => ({
        method: row.method,
        orders: Number(row.orders),
        revenue: Number(row.revenue),
      })),
    };
  }

  private addSheet(
    workbook: Workbook,
    name: string,
    period: string,
    headers: string[],
    rows: Array<Array<string | number>>,
  ): Worksheet {
    const sheet = workbook.addWorksheet(name);
    sheet.columns = headers.map((_, index) => ({
      width: index === 0 ? 36 : 18,
      // Cột đầu là tên, các cột sau là số
      style: index === 0 ? {} : { numFmt: MONEY_FORMAT },
    }));
    sheet.addRow([period]);
    sheet.addRow(headers).font = { bold: true };
    sheet.addRows(rows);
    return sheet;
  }

  private toDisplayDate(date: string): string {
    return date.split('-').reverse().join('/');
  }
}
