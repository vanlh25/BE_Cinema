import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ENV_VARS } from '../../../constants/env.constants';
import { CustomException } from '../../../core/exceptions/custom.exception';
import { EGatewayState } from '../enums/payment.enum';
import {
  IGatewayResult,
  unpaidResult,
} from '../interfaces/gateway-result.interface';

interface IPayPalTokenResponse {
  access_token?: string;
}

interface IPayPalLink {
  rel?: string;
  href?: string;
}

interface IPayPalCreateOrderResponse {
  id?: string;
  links?: IPayPalLink[];
}

interface IPayPalAmount {
  currency_code?: string;
  value?: string;
}

interface IPayPalOrderResponse {
  status?: string;
  purchase_units?: Array<{
    payments?: {
      captures?: Array<{
        id?: string;
        status?: string;
        amount?: IPayPalAmount;
      }>;
    };
  }>;
  details?: Array<{ issue?: string }>;
}

const PAYPAL_VND_TO_USD_RATE = 25000;
const GATEWAY_TIMEOUT_MS = 15000;
const QUERY_TIMEOUT_MS = 8000;
const PAYPAL_ISSUE_DECLINED = 'INSTRUMENT_DECLINED';

@Injectable()
export class PaypalService {
  private readonly logger = new Logger(PaypalService.name);
  private readonly baseUrl: string;

  constructor(private readonly configService: ConfigService) {
    const env =
      this.configService.get<string>(ENV_VARS.PAYPAL_ENVIRONMENT) || 'sandbox';
    this.baseUrl =
      env === 'sandbox'
        ? 'https://api-m.sandbox.paypal.com'
        : 'https://api-m.paypal.com';
  }

  convertVndToUsd(totalAmountVnd: number): string {
    return (totalAmountVnd / PAYPAL_VND_TO_USD_RATE).toFixed(2);
  }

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

  private async getAccessToken(): Promise<string> {
    const clientId = this.getRequiredEnv(ENV_VARS.PAYPAL_CLIENT_ID);
    const clientSecret = this.getRequiredEnv(ENV_VARS.PAYPAL_CLIENT_SECRET);
    const auth = Buffer.from(`${clientId}:${clientSecret}`).toString('base64');

    const response = await fetch(`${this.baseUrl}/v1/oauth2/token`, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${auth}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: 'grant_type=client_credentials',
      signal: AbortSignal.timeout(GATEWAY_TIMEOUT_MS),
    });

    const data = (await response.json()) as IPayPalTokenResponse;
    if (!response.ok || !data.access_token) {
      this.logger.error('PayPal getAccessToken failed');
      throw new CustomException(
        HttpStatus.BAD_GATEWAY,
        'PAYPAL_AUTH_FAILED',
        'Không thể kết nối đến cổng thanh toán PayPal',
      );
    }

    return data.access_token;
  }

  async buildPaymentUrl(
    orderCode: string,
    totalAmountVnd: number,
  ): Promise<{ approveUrl: string; paypalOrderId: string }> {
    const accessToken = await this.getAccessToken();
    const returnUrl = this.getRequiredEnv(ENV_VARS.PAYPAL_RETURN_URL);
    const cancelUrl = this.getRequiredEnv(ENV_VARS.PAYPAL_CANCEL_URL);
    const amountUsd = this.convertVndToUsd(totalAmountVnd);
    const encodedOrderCode = encodeURIComponent(orderCode);

    const requestBody = {
      intent: 'CAPTURE',
      purchase_units: [
        {
          reference_id: orderCode,
          amount: {
            currency_code: 'USD',
            value: amountUsd,
          },
        },
      ],
      payment_source: {
        paypal: {
          experience_context: {
            payment_method_preference: 'IMMEDIATE_PAYMENT_REQUIRED',
            brand_name: 'Cinema Booking',
            locale: 'vi-VN',
            landing_page: 'LOGIN',
            user_action: 'PAY_NOW',
            return_url: `${returnUrl}?orderCode=${encodedOrderCode}`,
            cancel_url: `${cancelUrl}?orderCode=${encodedOrderCode}`,
          },
        },
      },
    };

    const response = await fetch(`${this.baseUrl}/v2/checkout/orders`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(requestBody),
      signal: AbortSignal.timeout(GATEWAY_TIMEOUT_MS),
    });

    const data = (await response.json()) as IPayPalCreateOrderResponse;
    if (!response.ok || !data.id) {
      this.logger.error('PayPal createOrder failed');
      throw new CustomException(
        HttpStatus.BAD_GATEWAY,
        'PAYPAL_CREATE_FAILED',
        'Tạo đơn thanh toán PayPal thất bại',
      );
    }

    const approveLink = data.links?.find(
      (link) => link.rel === 'payer-action' || link.rel === 'approve',
    );
    if (!approveLink?.href) {
      throw new CustomException(
        HttpStatus.BAD_GATEWAY,
        'PAYPAL_NO_APPROVE_LINK',
        'PayPal không trả về liên kết xác nhận thanh toán',
      );
    }

    return { approveUrl: approveLink.href, paypalOrderId: data.id };
  }

  /**
   * Thu tiền một đơn PayPal khách đã đồng ý trả.
   *
   * @param paypalOrderId Mã đơn của PayPal
   * @param requestId Mã lần thanh toán, gửi kèm để gọi lại nhiều lần vẫn chỉ thu một lần
   * @param expectedVnd Số tiền VND của lần thanh toán
   */
  async captureOrder(
    paypalOrderId: string,
    requestId: string,
    expectedVnd: number,
  ): Promise<IGatewayResult> {
    try {
      const accessToken = await this.getAccessToken();
      const response = await fetch(
        `${this.baseUrl}/v2/checkout/orders/${encodeURIComponent(paypalOrderId)}/capture`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
            'PayPal-Request-Id': requestId,
          },
          signal: AbortSignal.timeout(GATEWAY_TIMEOUT_MS),
        },
      );
      const data = (await response.json()) as IPayPalOrderResponse;
      if (response.ok) {
        return this.toGatewayResult(data, expectedVnd);
      }
      const issue = data.details?.[0]?.issue;
      this.logger.warn(
        `PayPal từ chối thu tiền đơn ${paypalOrderId}: ${issue ?? response.status}`,
      );
      if (issue === PAYPAL_ISSUE_DECLINED) {
        return unpaidResult(EGatewayState.FAILED);
      }
    } catch (error) {
      this.logger.warn(
        `Không nhận được kết quả thu tiền PayPal ${paypalOrderId}: ${error instanceof Error ? error.message : 'lỗi không rõ'}`,
      );
    }
    // Lỗi mạng hoặc đơn đã thu từ trước: tiền có thể đã bị trừ nên phải hỏi lại, không đoán
    return this.queryPayment(paypalOrderId, expectedVnd);
  }

  /** Hỏi PayPal trạng thái của một đơn mà không thu tiền. */
  async queryPayment(
    paypalOrderId: string,
    expectedVnd: number,
  ): Promise<IGatewayResult> {
    try {
      const accessToken = await this.getAccessToken();
      const response = await fetch(
        `${this.baseUrl}/v2/checkout/orders/${encodeURIComponent(paypalOrderId)}`,
        {
          headers: { Authorization: `Bearer ${accessToken}` },
          signal: AbortSignal.timeout(QUERY_TIMEOUT_MS),
        },
      );
      if (!response.ok) {
        return unpaidResult(EGatewayState.UNKNOWN);
      }
      return this.toGatewayResult(
        (await response.json()) as IPayPalOrderResponse,
        expectedVnd,
      );
    } catch (error) {
      this.logger.warn(
        `Không tra cứu được đơn PayPal ${paypalOrderId}: ${error instanceof Error ? error.message : 'lỗi không rõ'}`,
      );
      return unpaidResult(EGatewayState.UNKNOWN);
    }
  }

  private toGatewayResult(
    order: IPayPalOrderResponse,
    expectedVnd: number,
  ): IGatewayResult {
    const capture = order.purchase_units?.[0]?.payments?.captures?.[0];
    if (capture?.status === 'COMPLETED') {
      return {
        state: EGatewayState.PAID,
        amount: this.toReceivedVnd(capture.amount, expectedVnd),
        transactionCode: capture.id ?? null,
      };
    }
    if (capture?.status === 'DECLINED' || capture?.status === 'FAILED') {
      return unpaidResult(EGatewayState.FAILED);
    }
    if (capture) {
      return unpaidResult(EGatewayState.UNKNOWN);
    }
    switch (order.status) {
      case 'APPROVED':
        return unpaidResult(EGatewayState.APPROVED);
      case 'CREATED':
      case 'SAVED':
      case 'PAYER_ACTION_REQUIRED':
        return unpaidResult(EGatewayState.PENDING);
      case 'VOIDED':
        return unpaidResult(EGatewayState.FAILED);
      default:
        return unpaidResult(EGatewayState.UNKNOWN);
    }
  }

  /** Đổi USD đã thu về VND; khớp đúng số đã yêu cầu thì trả lại số VND gốc để không lệch do làm tròn. */
  private toReceivedVnd(
    received: IPayPalAmount | undefined,
    expectedVnd: number,
  ): number | null {
    if (received?.currency_code !== 'USD' || !received.value) {
      return null;
    }
    return received.value === this.convertVndToUsd(expectedVnd)
      ? expectedVnd
      : Math.round(Number(received.value) * PAYPAL_VND_TO_USD_RATE);
  }
}
