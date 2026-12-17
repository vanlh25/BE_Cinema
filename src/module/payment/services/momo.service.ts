import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as crypto from 'crypto';
import { ENV_VARS } from '../../../constants/env.constants';
import { CustomException } from '../../../core/exceptions/custom.exception';

export interface IMoMoIpnPayload {
  partnerCode?: string;
  orderId?: string;
  requestId?: string;
  amount?: number | string;
  orderInfo?: string;
  orderType?: string;
  transId?: number | string;
  resultCode?: number | string;
  message?: string;
  payType?: string;
  responseTime?: number | string;
  extraData?: string;
  signature?: string;
}

interface IMoMoCreateOrderResponse {
  resultCode?: number;
  message?: string;
  payUrl?: string;
}

const GATEWAY_TIMEOUT_MS = 15000;

@Injectable()
export class MomoService {
  private readonly logger = new Logger(MomoService.name);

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

  /**
   * Khởi tạo đơn thanh toán MoMo và trả về đường dẫn payUrl để chuyển hướng người dùng.
   */
  async buildPaymentUrl(
    bookingCode: string,
    totalAmount: number,
  ): Promise<string> {
    const partnerCode = this.getRequiredEnv(ENV_VARS.MOMO_PARTNER_CODE);
    const accessKey = this.getRequiredEnv(ENV_VARS.MOMO_ACCESS_KEY);
    const secretKey = this.getRequiredEnv(ENV_VARS.MOMO_SECRET_KEY);
    const endpoint = this.getRequiredEnv(ENV_VARS.MOMO_ENDPOINT);
    const redirectUrl = this.getRequiredEnv(ENV_VARS.MOMO_REDIRECT_URL);
    const ipnUrl = this.getRequiredEnv(ENV_VARS.MOMO_IPN_URL);

    const amount = Math.round(totalAmount).toString();
    const orderInfo = `Thanh toan ve xem phim ${bookingCode}`;
    const requestId = `${bookingCode}-${Date.now()}`;
    const extraData = '';
    const requestType = 'payWithMethod';

    const rawSignature = [
      `accessKey=${accessKey}`,
      `amount=${amount}`,
      `extraData=${extraData}`,
      `ipnUrl=${ipnUrl}`,
      `orderId=${bookingCode}`,
      `orderInfo=${orderInfo}`,
      `partnerCode=${partnerCode}`,
      `redirectUrl=${redirectUrl}`,
      `requestId=${requestId}`,
      `requestType=${requestType}`,
    ].join('&');

    const signature = crypto
      .createHmac('sha256', secretKey)
      .update(rawSignature)
      .digest('hex');

    const requestBody = {
      partnerCode,
      partnerName: 'Cinema Booking',
      storeId: 'cinema-store',
      requestId,
      amount: Number(amount),
      orderId: bookingCode,
      orderInfo,
      redirectUrl,
      ipnUrl,
      lang: 'vi',
      requestType,
      extraData,
      signature,
    };

    const bodyString = JSON.stringify(requestBody);

    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(bodyString).toString(),
        },
        body: bodyString,
        signal: AbortSignal.timeout(GATEWAY_TIMEOUT_MS),
      });

      const data = (await response.json()) as IMoMoCreateOrderResponse;
      if (data.resultCode !== 0 || !data.payUrl) {
        this.logger.error(
          `MoMo createOrder failed (code=${data.resultCode}): ${data.message ?? 'Unknown'}`,
        );
        throw new CustomException(
          HttpStatus.BAD_GATEWAY,
          'MOMO_CREATE_FAILED',
          'Không thể khởi tạo giao dịch thanh toán MoMo',
        );
      }

      return data.payUrl;
    } catch (error) {
      if (error instanceof CustomException) {
        throw error;
      }
      this.logger.error(
        'Lỗi kết nối cổng thanh toán MoMo',
        error instanceof Error ? error.stack : undefined,
      );
      throw new CustomException(
        HttpStatus.BAD_GATEWAY,
        'MOMO_CONNECTION_ERROR',
        'Không thể kết nối đến cổng thanh toán MoMo',
      );
    }
  }

  /**
   * Xác minh chữ ký HMAC-SHA256 của MoMo IPN bằng timingSafeEqual và đối chiếu partnerCode.
   * Tuyệt đối không ghi expected signature ra log để tránh lộ thông tin nhạy cảm.
   */
  verifyIpnSignature(ipnData: IMoMoIpnPayload): boolean {
    try {
      const expectedPartnerCode = this.getRequiredEnv(
        ENV_VARS.MOMO_PARTNER_CODE,
      );
      const accessKey = this.getRequiredEnv(ENV_VARS.MOMO_ACCESS_KEY);
      const secretKey = this.getRequiredEnv(ENV_VARS.MOMO_SECRET_KEY);

      const {
        partnerCode,
        orderId,
        requestId,
        amount,
        orderInfo,
        orderType,
        transId,
        resultCode,
        message,
        payType,
        responseTime,
        extraData,
        signature: reqSignature,
      } = ipnData;

      if (
        typeof reqSignature !== 'string' ||
        reqSignature.length === 0 ||
        partnerCode !== expectedPartnerCode
      ) {
        return false;
      }

      const rawSignature = [
        `accessKey=${accessKey}`,
        `amount=${amount ?? ''}`,
        `extraData=${extraData ?? ''}`,
        `message=${message ?? ''}`,
        `orderId=${orderId ?? ''}`,
        `orderInfo=${orderInfo ?? ''}`,
        `orderType=${orderType ?? ''}`,
        `partnerCode=${partnerCode ?? ''}`,
        `payType=${payType ?? ''}`,
        `requestId=${requestId ?? ''}`,
        `responseTime=${responseTime ?? ''}`,
        `resultCode=${resultCode ?? ''}`,
        `transId=${transId ?? ''}`,
      ].join('&');

      const expectedSignature = crypto
        .createHmac('sha256', secretKey)
        .update(rawSignature)
        .digest('hex');

      const expectedBuf = Buffer.from(expectedSignature.toLowerCase(), 'utf8');
      const receivedBuf = Buffer.from(reqSignature.toLowerCase(), 'utf8');
      if (
        expectedBuf.length !== receivedBuf.length ||
        !crypto.timingSafeEqual(expectedBuf, receivedBuf)
      ) {
        this.logger.warn(`MoMo IPN signature mismatch for orderId=${orderId}`);
        return false;
      }

      return true;
    } catch {
      return false;
    }
  }
}
