import { EntityManager } from 'typeorm';
import { EMemberTier, EPointChange } from '../enums/loyalty.enum';
import { changePoints } from './change-points';
import {
  calculateEarnedPoints,
  findNextTier,
  resolveTier,
} from './member-tier';

describe('member tiers', () => {
  it.each([
    [0, EMemberTier.MEMBER, EMemberTier.SILVER],
    [1_999_999, EMemberTier.MEMBER, EMemberTier.SILVER],
    [2_000_000, EMemberTier.SILVER, EMemberTier.GOLD],
    [4_999_999, EMemberTier.SILVER, EMemberTier.GOLD],
    [5_000_000, EMemberTier.GOLD, undefined],
  ])('a yearly spend of %i is %s', (spend, tier, next) => {
    expect(resolveTier(spend).tier).toBe(tier);
    expect(findNextTier(spend)?.tier).toBe(next);
  });

  it('does not lose a point to floating point rounding', () => {
    // 175000 * 0.12 là 21000 nhưng số thực có thể ra 20999.999...
    for (let amount = 0; amount <= 1_000_000; amount += 5_000) {
      expect(calculateEarnedPoints(amount, 0.12)).toBe((amount * 12) / 100);
      expect(calculateEarnedPoints(amount, 0.15)).toBe((amount * 15) / 100);
    }
    expect(calculateEarnedPoints(99, 0.1)).toBe(9);
  });
});

describe('changePoints', () => {
  const update = jest.fn();
  const insert = jest.fn();
  const run = (balance: number | null, type: EPointChange, amount: number) =>
    changePoints(
      {
        findOne: () =>
          Promise.resolve(
            balance === null ? null : { id: 9, loyaltyPoints: balance },
          ),
        update,
        insert,
      } as unknown as EntityManager,
      { userId: 9, bookingId: 1, type, amount },
    );

  beforeEach(() => jest.clearAllMocks());

  it('refuses to spend more points than the customer has', async () => {
    await expect(run(100, EPointChange.USED, -101)).resolves.toBe(false);
    await expect(run(null, EPointChange.USED, -1)).resolves.toBe(false);
    expect(update).not.toHaveBeenCalled();
    expect(insert).not.toHaveBeenCalled();
  });

  it('keeps the balance and the history equal', async () => {
    await expect(run(100, EPointChange.USED, -100)).resolves.toBe(true);
    expect(update.mock.calls[0][2]).toEqual({ loyaltyPoints: 0 });
    expect(insert.mock.calls[0][1]).toMatchObject({
      amount: -100,
      balanceAfter: 0,
    });
  });

  it('writes nothing when nothing changes', async () => {
    await expect(run(0, EPointChange.REVOKED, -50)).resolves.toBe(true);
    await expect(run(5, EPointChange.USED, 0)).resolves.toBe(true);
    expect(insert).not.toHaveBeenCalled();
  });
});
