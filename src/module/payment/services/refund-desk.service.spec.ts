import { PaymentTransaction } from '../entities/payment-transaction.entity';
import { Payment } from '../entities/payment.entity';
import { Refund } from '../entities/refund.entity';
import { RefundDeskService } from './refund-desk.service';

describe('RefundDeskService.completeRefund', () => {
  const manager = { findOne: jest.fn(), update: jest.fn(), count: jest.fn() };
  const service = new RefundDeskService(
    ...([
      {},
      {
        transaction: (run: (m: unknown) => unknown) => run(manager),
        getRepository: () => ({ findOne: () => Promise.resolve(null) }),
      },
      {},
      {},
    ] as unknown as ConstructorParameters<typeof RefundDeskService>),
  );
  const complete = () => service.completeRefund(4, 2, { refundCode: 'FT123' });

  beforeEach(() => {
    jest.resetAllMocks();
    manager.findOne.mockResolvedValue({
      id: 4,
      bookingId: 1,
      paymentTransactionId: 5,
      amount: 90000,
    });
    manager.update.mockResolvedValue({ affected: 1 });
    manager.count.mockResolvedValue(0);
  });

  it('stores who refunded, when and with which code', async () => {
    await complete();
    expect(manager.update).toHaveBeenCalledWith(
      Refund,
      { id: 4, status: 'PENDING' },
      expect.objectContaining({
        status: 'REFUNDED',
        refundCode: 'FT123',
        processedById: 2,
        refundedAt: expect.any(Date),
      }),
    );
    expect(manager.update).toHaveBeenCalledWith(
      PaymentTransaction,
      { id: 5 },
      { status: 'REFUNDED' },
    );
    expect(manager.update).toHaveBeenCalledWith(Payment, expect.anything(), {
      status: 'REFUNDED',
    });
  });

  it('keeps the order waiting while another refund is open', async () => {
    manager.count.mockResolvedValue(1);
    await complete();
    expect(manager.update).not.toHaveBeenCalledWith(
      Payment,
      expect.anything(),
      expect.anything(),
    );
  });

  it('never overwrites a refund that is already recorded', async () => {
    manager.update.mockResolvedValue({ affected: 0 });
    await expect(complete()).rejects.toMatchObject({
      response: { error: { code: 'REFUND_ALREADY_COMPLETED' } },
    });
    expect(manager.update).toHaveBeenCalledTimes(1);
  });

  it('returns 404 for an unknown refund', async () => {
    manager.findOne.mockResolvedValue(null);
    await expect(complete()).rejects.toMatchObject({ status: 404 });
  });
});
