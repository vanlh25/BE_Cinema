import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHmac, timingSafeEqual } from 'crypto';
import { ENV_VARS } from '../../../constants/env.constants';
import { CustomException } from '../../../core/exceptions/custom.exception';
import { EGatewayState } from '../enums/payment.enum';
import {
  IGatewayResult,
  unpaidResult,
} from '../interfaces/gateway-result.interface';

interface IStripeSession {
  id?: string;
  url?: string | null;
  status?: string | null;
  payment_status?: string;
  amount_total?: number | null;
  currency?: string | null;
  client_reference_id?: string | null;
  payment_intent?: string | null;
  error?: { code?: string; type?: string };
}

interface IStripeReply {
  isOk: boolean;
  session: IStripeSession;
}

const STRIPE_SESSIONS_URL = 'https://api.stripe.com/v1/checkout/sessions';
// Cố định phiên bản để Stripe đổi API thì câu trả lời vẫn giữ nguyên dạng
const STRIPE_API_VERSION = '2025-03-31.basil';
const STRIPE_CURRENCY = 'vnd';
const STRIPE_TEST_KEY_PATTERN = /^(sk|rk)_test_/;
const STRIPE_AMOUNT_TOO_SMALL = 'amount_too_small';
// Stripe không cho đặt hạn dưới 30 phút, thêm 1 phút phòng khi đồng hồ hai bên lệch nhau
const SESSION_LIFETIME_SECONDS = 31 * 60;
const GATEWAY_TIMEOUT_MS = 15000;
const QUERY_TIMEOUT_MS = 8000;

/** Thanh toán bằng thẻ qua trang của Stripe, chỉ chạy ở chế độ thử nghiệm. */
@Injectable()
export class StripeService {
  private readonly logger = new Logger(StripeService.name);

  constructor(private readonly configService: ConfigService) {}

  /**
   * Tạo trang thanh toán của Stripe cho một lần trả tiền.
   *
   * @param orderCode Mã lần thanh toán, cũng là khóa chống tạo trùng
   * @param amountVnd Số tiền phải trả (VND)
   * @returns Địa chỉ trang thanh toán và mã phiên của Stripe
   * @throws CustomException (400) Khi số tiền nhỏ hơn mức Stripe nhận
   * @throws CustomException (502) Khi Stripe không tạo được trang thanh toán
   */
  async createSession(
    orderCode: string,
    amountVnd: number,
  ): Promise<{ payUrl: string; sessionId: string }> {
    const returnUrl = this.getRequiredEnv(ENV_VARS.STRIPE_RETURN_URL);
    const cancelUrl = this.getRequiredEnv(ENV_VARS.STRIPE_CANCEL_URL);
    const code = encodeURIComponent(orderCode);
    const expiresAt = Math.floor(Date.now() / 1000) + SESSION_LIFETIME_SECONDS;

    const body = new URLSearchParams({
      mode: 'payment',
      locale: 'vi',
      client_reference_id: orderCode,
      expires_at: String(expiresAt),
      // Chỉ nhận thẻ vì các cách trả khác có thể vài ngày sau mới có kết quả
      'payment_method_types[0]': 'card',
      'line_items[0][quantity]': '1',
      'line_items[0][price_data][currency]': STRIPE_CURRENCY,
      // VND không có phần lẻ nên gửi đúng số đồng, không nhân 100 như USD
      'line_items[0][price_data][unit_amount]': String(amountVnd),
      'line_items[0][price_data][product_data][name]': `Vé xem phim CinePulse ${orderCode}`,
      success_url: `${returnUrl}?orderCode=${code}`,
      cancel_url: `${cancelUrl}?orderCode=${code}&token=${this.signCancel(orderCode)}`,
    });

    let reply: IStripeReply;
    try {
      reply = await this.send('', GATEWAY_TIMEOUT_MS, body, orderCode);
    } catch (error) {
      this.logger.error(
        `Không kết nối được Stripe: ${this.describe(error)}`,
        error instanceof Error ? error.stack : undefined,
      );
      throw this.createFailed();
    }

    const { isOk, session } = reply;
    if (!isOk && session.error?.code === STRIPE_AMOUNT_TOO_SMALL) {
      throw new CustomException(
        HttpStatus.BAD_REQUEST,
        'PAYMENT_AMOUNT_TOO_SMALL',
        'Số tiền quá nhỏ để trả bằng thẻ, vui lòng chọn cách thanh toán khác',
      );
    }
    if (!isOk || !session.id || !session.url) {
      this.logger.error(
        `Stripe không tạo được trang thanh toán: ${session.error?.code ?? session.error?.type ?? 'không rõ'}`,
      );
      throw this.createFailed();
    }
    return { payUrl: session.url, sessionId: session.id };
  }

  /**
   * Hỏi Stripe kết quả của một phiên thanh toán.
   *
   * @param sessionId Mã phiên của Stripe
   * @param orderCode Mã lần thanh toán phải khớp với phiên
   */
  async queryPayment(
    sessionId: string,
    orderCode: string,
  ): Promise<IGatewayResult> {
    try {
      const reply = await this.send(
        `/${encodeURIComponent(sessionId)}`,
        QUERY_TIMEOUT_MS,
      );
      return reply.isOk
        ? this.toGatewayResult(reply.session, orderCode)
        : unpaidResult(EGatewayState.UNKNOWN);
    } catch (error) {
      this.logger.warn(
        `Không tra cứu được phiên Stripe của ${orderCode}: ${this.describe(error)}`,
      );
      return unpaidResult(EGatewayState.UNKNOWN);
    }
  }

  /**
   * Đóng trang thanh toán để khách không trả tiền cho đơn đã đổi hoặc hết hạn.
   *
   * @returns FAILED khi đã đóng, PAID nếu khách kịp trả trước đó
   */
  async closeSession(
    sessionId: string,
    orderCode: string,
  ): Promise<IGatewayResult> {
    try {
      const reply = await this.send(
        `/${encodeURIComponent(sessionId)}/expire`,
        QUERY_TIMEOUT_MS,
        new URLSearchParams(),
      );
      if (reply.isOk) {
        return this.toGatewayResult(reply.session, orderCode);
      }
    } catch (error) {
      this.logger.warn(
        `Không đóng được phiên Stripe của ${orderCode}: ${this.describe(error)}`,
      );
    }
    // Stripe từ chối đóng khi khách vừa trả xong, phải hỏi lại chứ không được coi là hỏng
    return this.queryPayment(sessionId, orderCode);
  }

  /** SECURITY: chỉ địa chỉ hủy do máy chủ tạo mới đóng được phiên, biết mã đơn thôi thì không đủ. */
  isCancelTokenValid(orderCode: string, token: string): boolean {
    const expected = Buffer.from(this.signCancel(orderCode));
    const received = Buffer.from(token);
    return (
      expected.length === received.length && timingSafeEqual(expected, received)
    );
  }

  // ─── PRIVATE HELPERS ──────────────────────────────────────────────────

  private toGatewayResult(
    session: IStripeSession,
    orderCode: string,
  ): IGatewayResult {
    if (session.client_reference_id !== orderCode) {
      return unpaidResult(EGatewayState.UNKNOWN);
    }
    if (session.payment_status === 'paid') {
      return {
        state: EGatewayState.PAID,
        // Khác loại tiền thì không quy đổi, để hệ thống xử lý như khoản lệch tiền
        amount:
          session.currency === STRIPE_CURRENCY
            ? (session.amount_total ?? null)
            : null,
        transactionCode: session.payment_intent ?? null,
      };
    }
    switch (session.status) {
      case 'open':
      case 'complete':
        return unpaidResult(EGatewayState.PENDING);
      case 'expired':
        return unpaidResult(EGatewayState.FAILED);
      default:
        return unpaidResult(EGatewayState.UNKNOWN);
    }
  }

  /** Có body thì gửi POST, không có thì đọc bằng GET. */
  private async send(
    path: string,
    timeoutMs: number,
    body?: URLSearchParams,
    idempotencyKey?: string,
  ): Promise<IStripeReply> {
    const response = await fetch(`${STRIPE_SESSIONS_URL}${path}`, {
      method: body ? 'POST' : 'GET',
      headers: {
        Authorization: `Bearer ${this.getTestKey()}`,
        'Stripe-Version': STRIPE_API_VERSION,
        ...(body && { 'Content-Type': 'application/x-www-form-urlencoded' }),
        ...(idempotencyKey && { 'Idempotency-Key': idempotencyKey }),
      },
      body: body?.toString(),
      signal: AbortSignal.timeout(timeoutMs),
    });
    return {
      isOk: response.ok,
      session: (await response.json()) as IStripeSession,
    };
  }

  private signCancel(orderCode: string): string {
    return createHmac('sha256', this.getTestKey())
      .update(`stripe-cancel:${orderCode}`)
      .digest('hex');
  }

  /** SECURITY: đồ án chỉ thanh toán thử, khóa thật bị từ chối để không lỡ thu tiền của khách. */
  private getTestKey(): string {
    const key = this.getRequiredEnv(ENV_VARS.STRIPE_SECRET_KEY);
    if (!STRIPE_TEST_KEY_PATTERN.test(key)) {
      this.logger.error('STRIPE_SECRET_KEY phải là khóa thử (sk_test_...)');
      throw this.configError(ENV_VARS.STRIPE_SECRET_KEY);
    }
    return key;
  }

  private getRequiredEnv(key: string): string {
    const value = this.configService.get<string>(key)?.trim();
    if (!value) {
      throw this.configError(key);
    }
    return value;
  }

  private configError(key: string): CustomException {
    return new CustomException(
      HttpStatus.INTERNAL_SERVER_ERROR,
      'PAYMENT_CONFIG_ERROR',
      `Thiếu cấu hình cổng thanh toán: ${key}`,
    );
  }

  private createFailed(): CustomException {
    return new CustomException(
      HttpStatus.BAD_GATEWAY,
      'STRIPE_CREATE_FAILED',
      'Không mở được trang thanh toán thẻ, vui lòng thử lại',
    );
  }

  private describe(error: unknown): string {
    return error instanceof Error ? error.message : 'lỗi không rõ';
  }
}
