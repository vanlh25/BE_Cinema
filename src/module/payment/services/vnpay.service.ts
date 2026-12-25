import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as crypto from 'crypto';
import { ENV_VARS } from '../../../constants/env.constants';
import { CustomException } from '../../../core/exceptions/custom.exception';
import { EGatewayState } from '../enums/payment.enum';
import {
  IGatewayResult,
  unpaidResult,
} from '../interfaces/gateway-result.interface';

export type VnpayQueryParams = Record<string, string | string[] | undefined>;

const VIETNAM_TIMEZONE = 'Asia/Ho_Chi_Minh';
const VNPAY_EXPIRE_MINUTES = 15;
const VNPAY_VERSION = '2.1.0';
const VNPAY_SUCCESS = '00';
const VNPAY_TRANSACTION_ERROR = '02';
const VNPAY_QUERY_NOT_FOUND = '91';
const VNPAY_WAITING = '01';
const VNPAY_DEFAULT_API_URL =
  'https://sandbox.vnpayment.vn/merchant_webapi/api/transaction';
const QUERY_TIMEOUT_MS = 8000;
const SERVER_IP = '127.0.0.1';
// Các mã chắc chắn chưa trừ tiền. Mã 07 (đã trừ tiền, bị nghi ngờ) và 99 cố ý không nằm ở đây
const VNPAY_FAILED_CODES: ReadonlySet<string> = new Set([
  '09',
  '10',
  '11',
  '12',
  '13',
  '24',
  '51',
  '65',
  '75',
  '79',
]);
// Thứ tự ghép chuỗi ký của phản hồi tra cứu theo tài liệu VNPay
const VNPAY_QUERY_RESPONSE_FIELDS = [
  'vnp_ResponseId',
  'vnp_Command',
  'vnp_ResponseCode',
  'vnp_Message',
  'vnp_TmnCode',
  'vnp_TxnRef',
  'vnp_Amount',
  'vnp_BankCode',
  'vnp_PayDate',
  'vnp_TransactionNo',
  'vnp_TransactionType',
  'vnp_TransactionStatus',
  'vnp_OrderInfo',
  'vnp_PromotionCode',
  'vnp_PromotionAmount',
] as const;

@Injectable()
export class VnpayService {
  private readonly logger = new Logger(VnpayService.name);

  constructor(private readonly configService: ConfigService) {}

  private getRequiredEnv(key: string): string {
    const value = this.configService.get<string>(key);
    if (!value) {
      throw new CustomException(
        HttpStatus.INTERNAL_SERVER_ERROR,
        'PAYMENT_CONFIG_ERROR',
        `Thiếu cấu hình cổng thanh toán: ${key}`,
      );
    }
    return value;
  }

  private sortObject(
    obj: Record<string, string | number | undefined>,
  ): Record<string, string> {
    const sorted: Record<string, string> = {};
    const keys = Object.keys(obj).sort();
    for (const key of keys) {
      const value = obj[key];
      if (value === undefined || value === null || value === '') {
        continue;
      }
      sorted[encodeURIComponent(key)] = encodeURIComponent(
        String(value),
      ).replace(/%20/g, '+');
    }
    return sorted;
  }

  private formatVietnamDateTime(date: Date): string {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: VIETNAM_TIMEZONE,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    }).formatToParts(date);

    const getPart = (type: string): string =>
      parts.find((p) => p.type === type)?.value ?? '00';

    return `${getPart('year')}${getPart('month')}${getPart('day')}${getPart('hour')}${getPart('minute')}${getPart('second')}`;
  }

  /**
   * Tạo URL thanh toán VNPay chuẩn múi giờ Việt Nam (GMT+7) kèm thời hạn giao dịch vnp_ExpireDate.
   */
  buildPaymentUrl(
    orderCode: string,
    totalAmount: number,
    ipAddr: string,
    bookingExpiresAt?: Date | null,
    createdAt: Date = new Date(),
  ): string {
    const tmnCode = this.getRequiredEnv(ENV_VARS.VNP_TMN_CODE);
    const secretKey = this.getRequiredEnv(ENV_VARS.VNP_HASH_SECRET);
    const vnpUrl = this.getRequiredEnv(ENV_VARS.VNP_URL);
    const returnUrl = this.getRequiredEnv(ENV_VARS.VNP_RETURN_URL);

    const maxExpireAt = new Date(
      createdAt.getTime() + VNPAY_EXPIRE_MINUTES * 60 * 1000,
    );
    // Link không được sống lâu hơn đơn, tránh khách trả tiền cho đơn đã bị hủy
    const expireAt =
      bookingExpiresAt && bookingExpiresAt < maxExpireAt
        ? bookingExpiresAt
        : maxExpireAt;

    const vnpParams: Record<string, string | number> = {
      vnp_Version: VNPAY_VERSION,
      vnp_Command: 'pay',
      vnp_TmnCode: tmnCode,
      vnp_Locale: 'vn',
      vnp_CurrCode: 'VND',
      vnp_TxnRef: orderCode,
      vnp_OrderInfo: `Thanh toan ve xem phim ${orderCode}`,
      vnp_OrderType: 'other',
      vnp_Amount: Math.round(totalAmount * 100),
      vnp_ReturnUrl: returnUrl,
      vnp_IpAddr: ipAddr || '127.0.0.1',
      vnp_CreateDate: this.formatVietnamDateTime(createdAt),
      vnp_ExpireDate: this.formatVietnamDateTime(expireAt),
    };

    const sortedParams = this.sortObject(vnpParams);
    const signData = Object.keys(sortedParams)
      .map((key) => `${key}=${sortedParams[key]}`)
      .join('&');

    const signed = crypto
      .createHmac('sha512', secretKey)
      .update(Buffer.from(signData, 'utf-8'))
      .digest('hex');

    sortedParams['vnp_SecureHash'] = signed;

    const queryString = Object.keys(sortedParams)
      .map((key) => `${key}=${sortedParams[key]}`)
      .join('&');

    return `${vnpUrl}?${queryString}`;
  }

  /**
   * Hỏi thẳng VNPay kết quả của một lần thanh toán (lệnh querydr).
   *
   * @param orderCode Mã vnp_TxnRef đã gửi lúc tạo link
   * @param createdAt Thời điểm tạo link, VNPay bắt gửi lại đúng giá trị này
   * @returns Kết quả đã chuẩn hóa; UNKNOWN khi không hỏi được hoặc phản hồi không đáng tin
   */
  async queryPayment(
    orderCode: string,
    createdAt: Date,
  ): Promise<IGatewayResult> {
    try {
      const secretKey = this.getRequiredEnv(ENV_VARS.VNP_HASH_SECRET);
      const apiUrl =
        this.configService.get<string>(ENV_VARS.VNP_API_URL) ||
        VNPAY_DEFAULT_API_URL;
      // Thứ tự khai báo cũng là thứ tự ghép chuỗi ký theo tài liệu VNPay
      const params = {
        vnp_RequestId: crypto.randomUUID().replace(/-/g, ''),
        vnp_Version: VNPAY_VERSION,
        vnp_Command: 'querydr',
        vnp_TmnCode: this.getRequiredEnv(ENV_VARS.VNP_TMN_CODE),
        vnp_TxnRef: orderCode,
        vnp_TransactionDate: this.formatVietnamDateTime(createdAt),
        vnp_CreateDate: this.formatVietnamDateTime(new Date()),
        vnp_IpAddr: SERVER_IP,
        vnp_OrderInfo: `Tra cuu giao dich ${orderCode}`,
      };

      const response = await fetch(apiUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...params,
          vnp_SecureHash: this.signPipeJoined(Object.values(params), secretKey),
        }),
        signal: AbortSignal.timeout(QUERY_TIMEOUT_MS),
      });
      const data = (await response.json()) as Record<
        string,
        string | undefined
      >;

      // SECURITY: chỉ tin câu trả lời có chữ ký đúng và thuộc đúng giao dịch đang hỏi
      const expectedHash = this.signPipeJoined(
        VNPAY_QUERY_RESPONSE_FIELDS.map((field) => data[field] ?? ''),
        secretKey,
      );
      if (!this.isSameHash(expectedHash, data.vnp_SecureHash ?? '')) {
        this.logger.warn(
          `VNPay không trả lời hợp lệ cho giao dịch ${orderCode} (mã ${data.vnp_ResponseCode ?? 'trống'})`,
        );
        return unpaidResult(EGatewayState.UNKNOWN);
      }
      // Khách chưa mở link thì VNPay chưa có giao dịch nào
      if (data.vnp_ResponseCode === VNPAY_QUERY_NOT_FOUND) {
        return unpaidResult(EGatewayState.PENDING);
      }
      if (
        data.vnp_ResponseCode !== VNPAY_SUCCESS ||
        data.vnp_TxnRef !== orderCode
      ) {
        return unpaidResult(EGatewayState.UNKNOWN);
      }
      // Mã phản hồi ở đây là của lệnh tra cứu nên chỉ xét trạng thái giao dịch
      return this.toGatewayResult({
        vnp_ResponseCode: VNPAY_SUCCESS,
        vnp_TransactionStatus: data.vnp_TransactionStatus,
        vnp_Amount: data.vnp_Amount,
        vnp_TransactionNo: data.vnp_TransactionNo,
      });
    } catch (error) {
      this.logger.warn(
        `Không tra cứu được giao dịch VNPay ${orderCode}: ${error instanceof Error ? error.message : 'lỗi không rõ'}`,
      );
      return unpaidResult(EGatewayState.UNKNOWN);
    }
  }

  /** Quy mã kết quả VNPay (IPN, trang quay về hoặc tra cứu) về trạng thái chung. */
  toGatewayResult(query: VnpayQueryParams): IGatewayResult {
    const responseCode = String(query['vnp_ResponseCode'] ?? '');
    const transactionStatus = String(query['vnp_TransactionStatus'] ?? '');

    // VNPay yêu cầu cả hai mã đều là 00 mới được coi là đã trả tiền
    if (responseCode === VNPAY_SUCCESS && transactionStatus === VNPAY_SUCCESS) {
      return {
        state: EGatewayState.PAID,
        // VNPay gửi số tiền đã nhân 100
        amount: Number(query['vnp_Amount']) / 100,
        transactionCode: String(query['vnp_TransactionNo'] ?? ''),
      };
    }
    if (
      transactionStatus === VNPAY_TRANSACTION_ERROR ||
      VNPAY_FAILED_CODES.has(responseCode)
    ) {
      return unpaidResult(EGatewayState.FAILED);
    }
    return unpaidResult(
      transactionStatus === VNPAY_WAITING
        ? EGatewayState.PENDING
        : EGatewayState.UNKNOWN,
    );
  }

  private signPipeJoined(values: string[], secretKey: string): string {
    return crypto
      .createHmac('sha512', secretKey)
      .update(Buffer.from(values.join('|'), 'utf-8'))
      .digest('hex');
  }

  private isSameHash(expected: string, received: string): boolean {
    const expectedBuf = Buffer.from(expected.toLowerCase(), 'utf8');
    const receivedBuf = Buffer.from(received.toLowerCase(), 'utf8');
    return (
      expectedBuf.length === receivedBuf.length &&
      crypto.timingSafeEqual(expectedBuf, receivedBuf)
    );
  }

  /**
   * Xác minh chữ ký HMAC-SHA512 của VNPay IPN bằng timingSafeEqual và kiểm tra vnp_TmnCode.
   */
  verifyIpnSignature(query: VnpayQueryParams): boolean {
    try {
      const expectedTmnCode = this.getRequiredEnv(ENV_VARS.VNP_TMN_CODE);
      const secretKey = this.getRequiredEnv(ENV_VARS.VNP_HASH_SECRET);

      const rawHash = query['vnp_SecureHash'];
      const rawTmnCode = query['vnp_TmnCode'];
      if (
        typeof rawHash !== 'string' ||
        rawHash.length === 0 ||
        rawTmnCode !== expectedTmnCode
      ) {
        return false;
      }

      const cleanParams: Record<string, string | undefined> = {};
      for (const [key, value] of Object.entries(query)) {
        if (key === 'vnp_SecureHash' || key === 'vnp_SecureHashType') {
          continue;
        }
        cleanParams[key] = Array.isArray(value) ? value[0] : value;
      }

      const sortedParams = this.sortObject(cleanParams);
      const signData = Object.keys(sortedParams)
        .map((key) => `${key}=${sortedParams[key]}`)
        .join('&');

      const expectedHash = crypto
        .createHmac('sha512', secretKey)
        .update(Buffer.from(signData, 'utf-8'))
        .digest('hex');

      if (!this.isSameHash(expectedHash, rawHash)) {
        this.logger.warn(
          `VNPay IPN signature mismatch for txnRef=${String(query['vnp_TxnRef'] ?? '')}`,
        );
        return false;
      }

      return true;
    } catch {
      return false;
    }
  }
}
