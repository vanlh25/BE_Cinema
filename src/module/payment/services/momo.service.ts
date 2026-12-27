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

interface IMoMoQueryResponse {
  orderId?: string;
  amount?: number | string;
  transId?: number | string;
  resultCode?: number | string;
}

const GATEWAY_TIMEOUT_MS = 15000;
const QUERY_TIMEOUT_MS = 8000;
const MINUTE_MS = 60_000;
const MOMO_CODE_SUCCESS = 0;
const MOMO_CODE_WAITING = 1000;
// Chỉ những mã chắc chắn chưa thu tiền; mã lạ phải để chờ rồi hỏi lại, không được coi là thất bại
const MOMO_FAILED_CODES: ReadonlySet<number> = new Set([
  1001, 1002, 1003, 1004, 1005, 1006, 1007, 1017, 1026, 4001, 4100,
]);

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
   *
   * @param orderCode Mã riêng của lần thanh toán này
   * @param totalAmount Số tiền VND
   * @param expiresAt Hạn của đơn đặt vé, link không được sống lâu hơn
   */
  async buildPaymentUrl(
    orderCode: string,
    totalAmount: number,
    expiresAt?: Date | null,
  ): Promise<string> {
    const partnerCode = this.getRequiredEnv(ENV_VARS.MOMO_PARTNER_CODE);
    const accessKey = this.getRequiredEnv(ENV_VARS.MOMO_ACCESS_KEY);
    const secretKey = this.getRequiredEnv(ENV_VARS.MOMO_SECRET_KEY);
    const endpoint = this.getRequiredEnv(ENV_VARS.MOMO_ENDPOINT);
    const redirectUrl = this.getRequiredEnv(ENV_VARS.MOMO_REDIRECT_URL);
    const ipnUrl = this.getRequiredEnv(ENV_VARS.MOMO_IPN_URL);

    const amount = Math.round(totalAmount).toString();
    const orderInfo = `Thanh toan ve xem phim ${orderCode}`;
    const requestId = `${orderCode}-${Date.now()}`;
    const extraData = '';
    const requestType = 'payWithMethod';

    const rawSignature = [
      `accessKey=${accessKey}`,
      `amount=${amount}`,
      `extraData=${extraData}`,
      `ipnUrl=${ipnUrl}`,
      `orderId=${orderCode}`,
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
      orderId: orderCode,
      orderInfo,
      redirectUrl,
      ipnUrl,
      lang: 'vi',
      requestType,
      // MoMo tính hạn theo phút; làm tròn xuống để link hết hạn trước đơn
      ...(expiresAt && {
        orderExpireTime: Math.max(
          1,
          Math.floor((expiresAt.getTime() - Date.now()) / MINUTE_MS),
        ),
      }),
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
   * Hỏi thẳng MoMo kết quả của một lần thanh toán, dùng khi không nhận được IPN.
   *
   * @param orderCode Mã đã gửi sang MoMo lúc tạo link
   * @returns Kết quả đã chuẩn hóa; UNKNOWN khi không hỏi được
   */
  async queryPayment(orderCode: string): Promise<IGatewayResult> {
    try {
      const partnerCode = this.getRequiredEnv(ENV_VARS.MOMO_PARTNER_CODE);
      const accessKey = this.getRequiredEnv(ENV_VARS.MOMO_ACCESS_KEY);
      const secretKey = this.getRequiredEnv(ENV_VARS.MOMO_SECRET_KEY);
      const endpoint = this.getRequiredEnv(ENV_VARS.MOMO_ENDPOINT).replace(
        /\/create$/,
        '/query',
      );
      const requestId = `${orderCode}-Q${Date.now()}`;
      const signature = crypto
        .createHmac('sha256', secretKey)
        .update(
          `accessKey=${accessKey}&orderId=${orderCode}&partnerCode=${partnerCode}&requestId=${requestId}`,
        )
        .digest('hex');

      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          partnerCode,
          requestId,
          orderId: orderCode,
          lang: 'vi',
          signature,
        }),
        signal: AbortSignal.timeout(QUERY_TIMEOUT_MS),
      });
      const data = (await response.json()) as IMoMoQueryResponse;
      // Không dùng câu trả lời của một giao dịch khác
      if (data.orderId !== orderCode) {
        return unpaidResult(EGatewayState.UNKNOWN);
      }
      return this.toGatewayResult(data);
    } catch (error) {
      this.logger.warn(
        `Không tra cứu được giao dịch MoMo ${orderCode}: ${error instanceof Error ? error.message : 'lỗi không rõ'}`,
      );
      return unpaidResult(EGatewayState.UNKNOWN);
    }
  }

  /** Quy mã kết quả MoMo (IPN hoặc tra cứu) về trạng thái chung. */
  toGatewayResult(
    data: Pick<IMoMoIpnPayload, 'resultCode' | 'amount' | 'transId'>,
  ): IGatewayResult {
    // Number('') và Number(null) bằng 0, trùng mã thành công, nên phải loại giá trị trống trước
    const code =
      data.resultCode === undefined ||
      data.resultCode === null ||
      data.resultCode === ''
        ? NaN
        : Number(data.resultCode);
    if (code === MOMO_CODE_SUCCESS) {
      return {
        state: EGatewayState.PAID,
        amount: Number(data.amount),
        transactionCode: String(data.transId ?? ''),
      };
    }
    if (code === MOMO_CODE_WAITING) {
      return unpaidResult(EGatewayState.PENDING);
    }
    return unpaidResult(
      MOMO_FAILED_CODES.has(code)
        ? EGatewayState.FAILED
        : EGatewayState.UNKNOWN,
    );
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
