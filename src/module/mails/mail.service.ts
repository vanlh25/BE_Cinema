import { ConfigService } from '@nestjs/config';
import { ENV_VARS } from '../../constants/env.constants';
import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Transporter } from 'nodemailer';
import type { Attachment } from 'nodemailer/lib/mailer';
import * as QRCode from 'qrcode';

export interface IBookingEmailTicketItem {
  qrCode: string;
  seatLabel: string;
  // Loại vé cần mang giấy tờ, trống với vé người lớn
  audienceLabel: string | null;
}

export interface IBookingConfirmationEmailPayload {
  toEmail: string;
  customerName: string;
  bookingCode: string;
  movieTitle: string;
  cinemaName: string;
  roomName: string;
  showtimeStart: Date;
  seatLabels: string[];
  totalAmount: number;
  tickets: IBookingEmailTicketItem[];
  // Mở lại đơn trên web khi ảnh QR trong email không hiện
  orderPath: string;
}

export interface INoticeEmailPayload {
  toEmail: string;
  customerName: string;
  subject: string;
  paragraphs: string[];
  // Các dòng thông tin dạng nhãn và giá trị
  details: Array<[string, string]>;
  action?: { label: string; url: string };
}

export const MAIL_TRANSPORT = Symbol('MAIL_TRANSPORT');

const VIETNAM_TIMEZONE = 'Asia/Ho_Chi_Minh';
const QR_IMAGE_WIDTH = 220;

/**
 * Service tập trung toàn bộ nghiệp vụ gửi email của hệ thống (OTP xác thực & vé điện tử kèm QR).
 */
@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);

  constructor(
    @Inject(MAIL_TRANSPORT) private readonly transport: Transporter,
    private readonly configService: ConfigService,
  ) {}

  /**
   * Gửi mã OTP xác thực 6 chữ số tới email người dùng cho đăng ký hoặc đặt lại mật khẩu.
   *
   * @param toEmail Địa chỉ email người nhận
   * @param otpCode Mã xác thực 6 chữ số
   * @param subject Tiêu đề email
   * @param title Tiêu đề hiển thị trong thân email
   * @param expireMinutes Thời hạn hiệu lực của mã tính bằng phút
   */
  async sendOtpEmail(
    toEmail: string,
    otpCode: string,
    subject: string,
    title: string,
    expireMinutes: number,
  ): Promise<void> {
    const safeTitle = this.escapeHtml(title);
    const safeOtp = this.escapeHtml(otpCode);

    await this.transport.sendMail({
      to: toEmail,
      subject,
      html: `
        <div style="font-family: Arial, sans-serif; max-width: 560px; margin: 0 auto; border: 1px solid #e5e7eb; border-radius: 10px; overflow: hidden;">
          <div style="background-color: #111827; padding: 20px; text-align: center; color: #ffffff;">
            <h2 style="margin: 0; font-size: 20px;">Cinema Booking Platform</h2>
          </div>
          <div style="padding: 28px; background-color: #ffffff; color: #1f2937;">
            <h3 style="margin-top: 0; color: #111827;">${safeTitle}</h3>
            <p>Xin chào,</p>
            <p>Mã xác thực (OTP) của bạn là:</p>
            <div style="background-color: #f3f4f6; padding: 16px; text-align: center; border-radius: 8px; margin: 20px 0;">
              <span style="font-size: 32px; font-weight: bold; letter-spacing: 6px; color: #b91c1c;">${safeOtp}</span>
            </div>
            <p style="font-size: 14px; color: #4b5563;">
              Mã này có hiệu lực trong vòng <strong>${expireMinutes} phút</strong>. Tuyệt đối không chia sẻ mã cho người khác.
            </p>
            <hr style="border: none; border-top: 1px solid #e5e7eb; margin: 24px 0;" />
            <p style="font-size: 12px; color: #9ca3af; text-align: center; margin: 0;">
              Email tự động từ hệ thống Cinema Booking. Vui lòng không trả lời email này.
            </p>
          </div>
        </div>
      `,
    });
  }

  /**
   * Gửi email xác nhận đặt vé thành công kèm ảnh QR inline (CID attachment chuẩn MIME)
   * giúp hiển thị ổn định trên Gmail, Outlook và Apple Mail.
   *
   * @param payload Thông tin đơn đặt vé, suất chiếu, rạp và danh sách mã QR từng vé
   */
  async sendBookingConfirmationEmail(
    payload: IBookingConfirmationEmailPayload,
  ): Promise<void> {
    // Bước 1: Tạo ảnh PNG QR và gắn đầy đủ MIME header inline cho từng vé
    const attachments: Attachment[] = [];
    const ticketCardsHtml: string[] = [];

    for (let index = 0; index < payload.tickets.length; index++) {
      const ticket = payload.tickets[index];
      const cid = `ticket-qr-${index + 1}@cinemabooking.local`;
      const qrBuffer = await QRCode.toBuffer(ticket.qrCode, {
        type: 'png',
        width: QR_IMAGE_WIDTH,
        margin: 2,
      });

      // Bắt buộc gắn contentType và contentDisposition='inline' để Gmail/Outlook nhúng đúng ảnh theo cid
      attachments.push({
        filename: `ticket-${index + 1}.png`,
        content: qrBuffer,
        cid,
        contentType: 'image/png',
        contentDisposition: 'inline',
      });

      ticketCardsHtml.push(`
        <div style="margin: 14px 0; padding: 16px; border: 1px dashed #cbd5e1; border-radius: 8px; text-align: center; background-color: #f8fafc;">
          <p style="margin: 0 0 8px 0; font-weight: bold; color: #0f172a;">
            Ghế ${this.escapeHtml(ticket.seatLabel)}${ticket.audienceLabel ? ` (${this.escapeHtml(ticket.audienceLabel)})` : ''} — Mã vé: ${this.escapeHtml(ticket.qrCode)}
          </p>
          <img src="cid:${cid}" alt="Mã QR vé ${this.escapeHtml(ticket.seatLabel)}" width="180" height="180" style="display: block; margin: 8px auto; border: 1px solid #e2e8f0; padding: 4px; background: #ffffff;" />
        </div>
      `);
    }

    // Bước 2: Định dạng giờ chiếu theo múi giờ Việt Nam và escape toàn bộ dữ liệu hiển thị
    const formattedShowtime = new Date(payload.showtimeStart).toLocaleString(
      'vi-VN',
      {
        timeZone: VIETNAM_TIMEZONE,
        hour: '2-digit',
        minute: '2-digit',
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
      },
    );
    const formattedTotal = payload.totalAmount.toLocaleString('vi-VN');
    const safeSeats = payload.seatLabels
      .map((label) => this.escapeHtml(label))
      .join(', ');

    // Bước 3: Gửi email xác nhận vé kèm toàn bộ ảnh QR đính kèm inline
    await this.transport.sendMail({
      to: payload.toEmail,
      subject: `[Cinema Booking] Xác nhận đặt vé thành công - ${payload.bookingCode}`,
      html: `
        <div style="font-family: Arial, sans-serif; max-width: 620px; margin: 0 auto; border: 1px solid #e5e7eb; border-radius: 10px; overflow: hidden;">
          <div style="background-color: #111827; padding: 22px; text-align: center; color: #ffffff;">
            <h2 style="margin: 0;">Đặt Vé Xem Phim Thành Công</h2>
          </div>
          <div style="padding: 24px; background-color: #ffffff; color: #1f2937;">
            <p>Xin chào <strong>${this.escapeHtml(payload.customerName)}</strong>,</p>
            <p>Cảm ơn bạn đã đặt vé tại Cinema Booking. Dưới đây là thông tin vé điện tử của bạn:</p>
            <table style="width: 100%; border-collapse: collapse; margin: 16px 0; font-size: 14px;">
              <tr>
                <td style="padding: 8px 0; color: #6b7280;">Mã đơn đặt vé:</td>
                <td style="padding: 8px 0; font-weight: bold;">${this.escapeHtml(payload.bookingCode)}</td>
              </tr>
              <tr>
                <td style="padding: 8px 0; color: #6b7280;">Phim:</td>
                <td style="padding: 8px 0; font-weight: bold;">${this.escapeHtml(payload.movieTitle)}</td>
              </tr>
              <tr>
                <td style="padding: 8px 0; color: #6b7280;">Rạp &amp; Phòng chiếu:</td>
                <td style="padding: 8px 0;">${this.escapeHtml(payload.cinemaName)} — ${this.escapeHtml(payload.roomName)}</td>
              </tr>
              <tr>
                <td style="padding: 8px 0; color: #6b7280;">Suất chiếu:</td>
                <td style="padding: 8px 0;">${this.escapeHtml(formattedShowtime)}</td>
              </tr>
              <tr>
                <td style="padding: 8px 0; color: #6b7280;">Ghế đã đặt:</td>
                <td style="padding: 8px 0; font-weight: bold;">${safeSeats}</td>
              </tr>
              <tr>
                <td style="padding: 8px 0; color: #6b7280;">Tổng thanh toán:</td>
                <td style="padding: 8px 0; font-weight: bold; color: #b91c1c;">${formattedTotal} VNĐ</td>
              </tr>
            </table>
            <h3 style="margin: 20px 0 8px 0; color: #111827;">Mã QR Soát Vé Tại Rạp</h3>
            <p style="margin-top: 0; font-size: 13px; color: #4b5563;">
              Vui lòng xuất trình mã QR bên dưới cho nhân viên soát vé trước giờ chiếu.
            </p>
            ${
              payload.tickets.some((ticket) => ticket.audienceLabel)
                ? '<p style="font-size: 13px; color: #b45309;">Đơn có vé học sinh, sinh viên hoặc trẻ em. Hãy mang theo thẻ hoặc giấy tờ có ngày sinh, nhân viên sẽ kiểm tra khi vào phòng chiếu.</p>'
                : ''
            }
            ${ticketCardsHtml.join('')}
            <p style="margin: 20px 0 0 0; font-size: 13px; color: #4b5563;">
              Không thấy mã QR? <a href="${this.escapeHtml(this.getFrontendUrl() + payload.orderPath)}" style="color: #b91c1c;">Mở vé trên CinePulse</a>
            </p>
            <p style="margin: 20px 0 0 0; font-size: 13px; color: #4b5563;">
              Vé đã thanh toán không hủy và không đổi được. Tiền chỉ được hoàn khi rạp hủy hoặc đổi giờ suất chiếu.
            </p>
          </div>
        </div>
      `,
      attachments,
    });

    this.logger.log(
      `Đã gửi email vé điện tử (${payload.tickets.length} QR) cho đơn ${payload.bookingCode}`,
    );
  }

  /**
   * Gửi email thông báo ngắn: nhắc giờ chiếu, tài khoản nhân viên, v.v.
   *
   * @param payload Nội dung thuần chữ, mọi giá trị đều được escape trước khi chèn vào HTML
   */
  async sendNoticeEmail(payload: INoticeEmailPayload): Promise<void> {
    const paragraphs = payload.paragraphs
      .map(
        (text) => `<p style="line-height: 1.6;">${this.escapeHtml(text)}</p>`,
      )
      .join('');
    const details = payload.details
      .map(
        ([label, value]) => `
              <tr>
                <td style="padding: 8px 0; color: #6b7280;">${this.escapeHtml(label)}</td>
                <td style="padding: 8px 0; font-weight: bold;">${this.escapeHtml(value)}</td>
              </tr>`,
      )
      .join('');
    const action = payload.action
      ? `<p style="margin: 24px 0;"><a href="${this.escapeHtml(payload.action.url)}" style="display: inline-block; padding: 12px 20px; background-color: #b91c1c; color: #ffffff; text-decoration: none; border-radius: 8px; font-weight: bold;">${this.escapeHtml(payload.action.label)}</a></p>`
      : '';

    await this.transport.sendMail({
      to: payload.toEmail,
      subject: `[Cinema Booking] ${payload.subject}`,
      html: `
        <div style="font-family: Arial, sans-serif; max-width: 620px; margin: 0 auto; border: 1px solid #e5e7eb; border-radius: 10px; overflow: hidden;">
          <div style="background-color: #111827; padding: 22px; text-align: center; color: #ffffff;">
            <h2 style="margin: 0;">${this.escapeHtml(payload.subject)}</h2>
          </div>
          <div style="padding: 24px; background-color: #ffffff; color: #1f2937;">
            <p>Xin chào <strong>${this.escapeHtml(payload.customerName || payload.toEmail)}</strong>,</p>
            ${paragraphs}
            <table style="width: 100%; border-collapse: collapse; margin: 16px 0; font-size: 14px;">${details}
            </table>
            ${action}
          </div>
        </div>
      `,
    });
  }

  private getFrontendUrl(): string {
    const raw =
      this.configService.get<string>(ENV_VARS.FRONTEND_URL) ||
      'http://localhost:5173';
    return raw.split(',')[0].trim();
  }

  /**
   * Escape các ký tự HTML đặc biệt để chống chèn mã HTML khi nội dung chứa tên người dùng hoặc tên phim.
   */
  private escapeHtml(raw: string): string {
    return raw
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }
}
