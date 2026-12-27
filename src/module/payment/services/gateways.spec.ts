import { ConfigService } from '@nestjs/config';
import * as crypto from 'crypto';
import { EGatewayState } from '../enums/payment.enum';
import { MomoService } from './momo.service';
import { PaypalService } from './paypal.service';
import { VnpayService } from './vnpay.service';

const env: Record<string, string> = {
  MOMO_PARTNER_CODE: 'P',
  MOMO_ACCESS_KEY: 'A',
  MOMO_SECRET_KEY: 'S',
  MOMO_ENDPOINT: 'https://momo.test/v2/gateway/api/create',
  MOMO_REDIRECT_URL: 'http://localhost/return',
  MOMO_IPN_URL: 'http://localhost/ipn',
  VNP_TMN_CODE: 'TMN',
  VNP_HASH_SECRET: 'V',
  PAYPAL_CLIENT_ID: 'I',
  PAYPAL_CLIENT_SECRET: 'C',
};
const config = { get: (key: string) => env[key] } as unknown as ConfigService;

describe('gateway answers', () => {
  let fetchMock: jest.SpyInstance;
  const reply = (body: unknown, ok = true) =>
    fetchMock.mockResolvedValueOnce({
      ok,
      status: ok ? 200 : 422,
      json: () => Promise.resolve(body),
    });
  beforeEach(() => {
    fetchMock = jest.spyOn(global, 'fetch');
  });
  afterEach(() => fetchMock.mockRestore());

  describe('MoMo', () => {
    const momo = new MomoService(config);

    it.each([
      [0, EGatewayState.PAID],
      ['0', EGatewayState.PAID],
      [1000, EGatewayState.PENDING],
      [1003, EGatewayState.FAILED],
      [1005, EGatewayState.FAILED],
      [1006, EGatewayState.FAILED],
      [7000, EGatewayState.UNKNOWN],
      [9000, EGatewayState.UNKNOWN],
      [99, EGatewayState.UNKNOWN],
      ['', EGatewayState.UNKNOWN],
      [undefined, EGatewayState.UNKNOWN],
    ])('maps code %p to %s', (resultCode, state) => {
      expect(
        momo.toGatewayResult({ resultCode, amount: 1, transId: 2 }).state,
      ).toBe(state);
    });

    it('never trusts an answer about another order or a dead connection', async () => {
      reply({ orderId: 'OTHER', resultCode: 0, amount: 90000 });
      await expect(momo.queryPayment('BK-1')).resolves.toMatchObject({
        state: EGatewayState.UNKNOWN,
      });
      fetchMock.mockRejectedValueOnce(new Error('timeout'));
      await expect(momo.queryPayment('BK-1')).resolves.toMatchObject({
        state: EGatewayState.UNKNOWN,
      });
    });

    it('asks for a link that ends before the order', async () => {
      reply({ resultCode: 0, payUrl: 'https://pay' });
      await momo.buildPaymentUrl('BK-1', 90000, new Date(Date.now() + 290_000));
      const body = JSON.parse(
        (fetchMock.mock.calls[0][1] as { body: string }).body,
      ) as { orderExpireTime: number };
      expect(body.orderExpireTime).toBe(4);
    });
  });

  describe('VNPay', () => {
    const vnpay = new VnpayService(config);
    const signed = (data: Record<string, string>) => {
      const fields = [
        'ResponseId',
        'Command',
        'ResponseCode',
        'Message',
        'TmnCode',
        'TxnRef',
        'Amount',
        'BankCode',
        'PayDate',
        'TransactionNo',
        'TransactionType',
        'TransactionStatus',
        'OrderInfo',
        'PromotionCode',
        'PromotionAmount',
      ];
      const raw = fields.map((field) => data[`vnp_${field}`] ?? '').join('|');
      return {
        ...data,
        vnp_SecureHash: crypto
          .createHmac('sha512', 'V')
          .update(raw)
          .digest('hex'),
      };
    };
    const answer = {
      vnp_ResponseCode: '00',
      vnp_TxnRef: 'BK-1',
      vnp_Amount: '9000000',
      vnp_TransactionNo: '77',
      vnp_TransactionStatus: '00',
    };

    it('reads a signed paid answer in VND', async () => {
      reply(signed(answer));
      await expect(vnpay.queryPayment('BK-1', new Date())).resolves.toEqual({
        state: EGatewayState.PAID,
        amount: 90000,
        transactionCode: '77',
      });
    });

    it('rejects a forged answer or one for another order', async () => {
      reply({ ...answer, vnp_SecureHash: 'x' });
      await expect(
        vnpay.queryPayment('BK-1', new Date()),
      ).resolves.toMatchObject({ state: EGatewayState.UNKNOWN });
      reply(signed({ ...answer, vnp_TxnRef: 'BK-2' }));
      await expect(
        vnpay.queryPayment('BK-1', new Date()),
      ).resolves.toMatchObject({ state: EGatewayState.UNKNOWN });
    });

    it.each([
      ['24', '02', EGatewayState.FAILED],
      ['00', '01', EGatewayState.PENDING],
      ['07', '07', EGatewayState.UNKNOWN],
      ['00', '04', EGatewayState.UNKNOWN],
    ])(
      'maps response %s and status %s to %s',
      (vnp_ResponseCode, vnp_TransactionStatus, state) => {
        expect(
          vnpay.toGatewayResult({ vnp_ResponseCode, vnp_TransactionStatus })
            .state,
        ).toBe(state);
      },
    );
  });

  describe('PayPal', () => {
    const paypal = new PaypalService(config);
    const token = { access_token: 't' };
    const captured = (value: string, status = 'COMPLETED') => ({
      status: 'COMPLETED',
      purchase_units: [
        {
          payments: {
            captures: [
              { id: 'CAP', status, amount: { currency_code: 'USD', value } },
            ],
          },
        },
      ],
    });

    it('asks again instead of guessing when the capture answer is lost', async () => {
      reply(token);
      fetchMock.mockRejectedValueOnce(new Error('timeout'));
      reply(token);
      reply(captured('3.60'));
      await expect(paypal.captureOrder('PP', 'BK-1', 90000)).resolves.toEqual({
        state: EGatewayState.PAID,
        amount: 90000,
        transactionCode: 'CAP',
      });
    });

    it('reports a different captured amount', async () => {
      reply(token);
      reply(captured('2.00'));
      await expect(
        paypal.captureOrder('PP', 'BK-1', 90000),
      ).resolves.toMatchObject({ amount: 50000 });
    });

    it('treats a declined card as failed and a held payment as undecided', async () => {
      reply(token);
      reply({ details: [{ issue: 'INSTRUMENT_DECLINED' }] }, false);
      await expect(
        paypal.captureOrder('PP', 'BK-1', 90000),
      ).resolves.toMatchObject({ state: EGatewayState.FAILED });
      reply(token);
      reply(captured('3.60', 'PENDING'));
      await expect(paypal.queryPayment('PP', 90000)).resolves.toMatchObject({
        state: EGatewayState.UNKNOWN,
      });
    });
  });
});
