import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ENV_VARS } from '../../../constants/env.constants';
import { CustomException } from '../../../core/exceptions/custom.exception';

export interface IPayPalCaptureResult {
  completed: boolean;
  capturedAmount: string | null;
  currencyCode: string | null;
  referenceId: string | null;
}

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

interface IPayPalCaptureResponse {
  status?: string;
  purchase_units?: Array<{
    reference_id?: string;
    payments?: {
      captures?: Array<{
        status?: string;
        amount?: {
          currency_code?: string;
          value?: string;
        };
      }>;
    };
  }>;
}

const PAYPAL_VND_TO_USD_RATE = 25000;
const GATEWAY_TIMEOUT_MS = 15000;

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
    bookingCode: string,
    totalAmountVnd: number,
  ): Promise<{ approveUrl: string; paypalOrderId: string }> {
    const accessToken = await this.getAccessToken();
    const returnUrl = this.getRequiredEnv(ENV_VARS.PAYPAL_RETURN_URL);
    const cancelUrl = this.getRequiredEnv(ENV_VARS.PAYPAL_CANCEL_URL);
    const amountUsd = this.convertVndToUsd(totalAmountVnd);
    const encodedBookingCode = encodeURIComponent(bookingCode);

    const requestBody = {
      intent: 'CAPTURE',
      purchase_units: [
        {
          reference_id: bookingCode,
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
            return_url: `${returnUrl}?bookingCode=${encodedBookingCode}`,
            cancel_url: `${cancelUrl}?bookingCode=${encodedBookingCode}`,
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
   * Thực hiện capture đơn PayPal và trích xuất số tiền, tiền tệ, reference_id để đối chiếu chống giả mạo.
   */
  async captureOrder(paypalOrderId: string): Promise<IPayPalCaptureResult> {
    const accessToken = await this.getAccessToken();

    const response = await fetch(
      `${this.baseUrl}/v2/checkout/orders/${encodeURIComponent(paypalOrderId)}/capture`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        signal: AbortSignal.timeout(GATEWAY_TIMEOUT_MS),
      },
    );

    const data = (await response.json()) as IPayPalCaptureResponse;
    if (!response.ok) {
      this.logger.error(`PayPal captureOrder failed for order=${paypalOrderId}`);
      return {
        completed: false,
        capturedAmount: null,
        currencyCode: null,
        referenceId: null,
      };
    }

    const firstUnit = data.purchase_units?.[0];
    const firstCapture = firstUnit?.payments?.captures?.[0];
    const isCompleted =
      data.status === 'COMPLETED' &&
      (!firstCapture || firstCapture.status === 'COMPLETED');

    return {
      completed: isCompleted,
      capturedAmount: firstCapture?.amount?.value ?? null,
      currencyCode: firstCapture?.amount?.currency_code ?? null,
      referenceId: firstUnit?.reference_id ?? null,
    };
  }
}
