import { ConfigService } from '@nestjs/config';
import { EGatewayState } from '../enums/payment.enum';
import { StripeService } from './stripe.service';

const ORDER = 'BK-1-AAA';
const env: Record<string, string> = {
  STRIPE_SECRET_KEY: 'sk_test_fake',
  STRIPE_RETURN_URL: 'http://localhost:3000/payments/stripe/return',
  STRIPE_CANCEL_URL: 'http://localhost:3000/payments/stripe/cancel',
};
const withEnv = (values: Record<string, string>) =>
  new StripeService({
    get: (key: string) => values[key],
  } as unknown as ConfigService);

const failWith = (code: string) => ({ response: { error: { code } } });

describe('StripeService', () => {
  const stripe = withEnv(env);
  let fetchMock: jest.SpyInstance<
    Promise<Response>,
    Parameters<typeof global.fetch>
  >;
  const reply = (body: unknown, status = 200) =>
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify(body), { status }),
    );
  const session = (data: object) => ({
    id: 'cs_1',
    client_reference_id: ORDER,
    currency: 'vnd',
    amount_total: 90000,
    payment_intent: 'pi_1',
    payment_status: 'unpaid',
    ...data,
  });

  beforeEach(() => {
    fetchMock = jest.spyOn(global, 'fetch');
  });
  afterEach(() => fetchMock.mockRestore());

  it('gửi đúng số đồng, không nhân 100, và dùng mã giao dịch để chống tạo trùng', async () => {
    reply({ id: 'cs_1', url: 'https://checkout.stripe.com/c/pay/cs_1' });

    await expect(stripe.createSession(ORDER, 90000)).resolves.toEqual({
      payUrl: 'https://checkout.stripe.com/c/pay/cs_1',
      sessionId: 'cs_1',
    });

    const options = fetchMock.mock.calls[0][1];
    const body = new URLSearchParams(options?.body as string);
    expect(body.get('line_items[0][price_data][unit_amount]')).toBe('90000');
    expect(body.get('line_items[0][price_data][currency]')).toBe('vnd');
    expect(options?.headers).toMatchObject({ 'Idempotency-Key': ORDER });
    // Stripe từ chối hạn dưới 30 phút
    expect(Number(body.get('expires_at'))).toBeGreaterThan(
      Date.now() / 1000 + 30 * 60,
    );
  });

  it('từ chối khóa thật và khóa bỏ trống trước khi gọi Stripe', async () => {
    for (const key of ['sk_live_abc', '', 'your_stripe_test_secret_key']) {
      await expect(
        withEnv({ ...env, STRIPE_SECRET_KEY: key }).createSession(ORDER, 90000),
      ).rejects.toMatchObject(failWith('PAYMENT_CONFIG_ERROR'));
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('báo rõ số tiền quá nhỏ, lỗi khác thì báo chưa mở được trang thanh toán', async () => {
    reply({ error: { code: 'amount_too_small' } }, 400);
    await expect(stripe.createSession(ORDER, 1000)).rejects.toMatchObject(
      failWith('PAYMENT_AMOUNT_TOO_SMALL'),
    );
    reply({ error: { type: 'invalid_request_error' } }, 401);
    await expect(stripe.createSession(ORDER, 90000)).rejects.toMatchObject(
      failWith('STRIPE_CREATE_FAILED'),
    );
    fetchMock.mockRejectedValueOnce(new Error('timeout'));
    await expect(stripe.createSession(ORDER, 90000)).rejects.toMatchObject(
      failWith('STRIPE_CREATE_FAILED'),
    );
  });

  it.each([
    [{ payment_status: 'paid', status: 'complete' }, EGatewayState.PAID, 90000],
    [{ status: 'open' }, EGatewayState.PENDING, null],
    [{ status: 'complete' }, EGatewayState.PENDING, null],
    [{ status: 'expired' }, EGatewayState.FAILED, null],
    [{ status: 'la' }, EGatewayState.UNKNOWN, null],
    // Phiên của đơn khác không được dùng để xác nhận đơn này
    [
      { payment_status: 'paid', client_reference_id: 'BK-2' },
      EGatewayState.UNKNOWN,
      null,
    ],
    [{ payment_status: 'paid', currency: 'usd' }, EGatewayState.PAID, null],
  ])('đọc %j thành %s', async (data, state, amount) => {
    reply(session(data));
    await expect(stripe.queryPayment('cs_1', ORDER)).resolves.toMatchObject({
      state,
      amount,
    });
  });

  it('mất mạng hoặc Stripe báo lỗi thì chưa kết luận', async () => {
    fetchMock.mockRejectedValueOnce(new Error('timeout'));
    await expect(stripe.queryPayment('cs_1', ORDER)).resolves.toMatchObject({
      state: EGatewayState.UNKNOWN,
    });
    reply({ error: {} }, 500);
    await expect(stripe.queryPayment('cs_1', ORDER)).resolves.toMatchObject({
      state: EGatewayState.UNKNOWN,
    });
  });

  it('không đóng được vì khách vừa trả xong thì ghi nhận tiền', async () => {
    reply({ error: { type: 'invalid_request_error' } }, 400);
    reply(session({ payment_status: 'paid', status: 'complete' }));
    await expect(stripe.closeSession('cs_1', ORDER)).resolves.toMatchObject({
      state: EGatewayState.PAID,
      transactionCode: 'pi_1',
    });
  });

  it('chỉ nhận yêu cầu hủy có mã do máy chủ ký', async () => {
    reply({ id: 'cs_1', url: 'https://checkout.stripe.com/c/pay/cs_1' });
    await stripe.createSession(ORDER, 90000);
    const body = new URLSearchParams(
      fetchMock.mock.calls[0][1]?.body as string,
    );
    const token =
      new URL(body.get('cancel_url') ?? '').searchParams.get('token') ?? '';

    expect(stripe.isCancelTokenValid(ORDER, token)).toBe(true);
    expect(stripe.isCancelTokenValid('BK-2-BBB', token)).toBe(false);
    expect(stripe.isCancelTokenValid(ORDER, '')).toBe(false);
  });
});
