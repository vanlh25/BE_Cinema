import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as crypto from 'crypto';
import { ENV_VARS } from '../../../constants/env.constants';
import { CustomException } from '../../../core/exceptions/custom.exception';

export type VnpayQueryParams = Record<string, string | string[] | undefined>;

const VIETNAM_TIMEZONE = 'Asia/Ho_Chi_Minh';
const VNPAY_EXPIRE_MINUTES = 15;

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
    bookingCode: string,
    totalAmount: number,
    ipAddr: string,
    bookingExpiresAt?: Date | null,
  ): string {
    const tmnCode = this.getRequiredEnv(ENV_VARS.VNP_TMN_CODE);
    const secretKey = this.getRequiredEnv(ENV_VARS.VNP_HASH_SECRET);
    const vnpUrl = this.getRequiredEnv(ENV_VARS.VNP_URL);
    const returnUrl = this.getRequiredEnv(ENV_VARS.VNP_RETURN_URL);

    const now = new Date();
    const maxExpireAt = new Date(now.getTime() + VNPAY_EXPIRE_MINUTES * 60 * 1000);
    // Link không được sống lâu hơn đơn, tránh khách trả tiền cho đơn đã bị hủy
    const expireAt =
      bookingExpiresAt && bookingExpiresAt < maxExpireAt
        ? bookingExpiresAt
        : maxExpireAt;

    const vnpParams: Record<string, string | number> = {
      vnp_Version: '2.1.0',
      vnp_Command: 'pay',
      vnp_TmnCode: tmnCode,
      vnp_Locale: 'vn',
      vnp_CurrCode: 'VND',
      vnp_TxnRef: bookingCode,
      vnp_OrderInfo: `Thanh toan ve xem phim ${bookingCode}`,
      vnp_OrderType: 'other',
      vnp_Amount: Math.round(totalAmount * 100),
      vnp_ReturnUrl: returnUrl,
      vnp_IpAddr: ipAddr || '127.0.0.1',
      vnp_CreateDate: this.formatVietnamDateTime(now),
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

      const expectedBuf = Buffer.from(expectedHash.toLowerCase(), 'utf8');
      const receivedBuf = Buffer.from(rawHash.toLowerCase(), 'utf8');
      if (
        expectedBuf.length !== receivedBuf.length ||
        !crypto.timingSafeEqual(expectedBuf, receivedBuf)
      ) {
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
