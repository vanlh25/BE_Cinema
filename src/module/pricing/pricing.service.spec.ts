import { DataSource, QueryFailedError } from 'typeorm';
import { UpdatePriceRulesDto } from './dto/pricing.dto';
import { PricingService } from './pricing.service';

describe('PricingService rules', () => {
  const repository = {
    find: jest.fn(),
    findOne: jest.fn(),
    save: jest.fn(),
  };
  const transaction = jest.fn();
  const service = new PricingService({
    getRepository: () => repository,
    transaction,
  } as unknown as DataSource);
  const dto: UpdatePriceRulesDto = {
    vipSeatSurcharge: 0,
    coupleSeatSurcharge: 0,
    format3dSurcharge: 0,
    holidaySurcharge: 0,
    studentDiscount: 20000,
    childDiscount: 30000,
    timeSlots: [
      { startTime: '00:00', amount: -10000 },
      { startTime: '12:00', amount: 0 },
    ],
  };
  const withCode = (code: string) => ({ response: { error: { code } } });

  beforeEach(() => {
    jest.clearAllMocks();
    repository.find.mockResolvedValue([{ price: 85000 }]);
    repository.findOne.mockResolvedValue({ id: 1 });
  });

  it.each([
    ['trùng giờ', [dto.timeSlots[0], dto.timeSlots[0]]],
    ['không phủ từ đầu ngày', [dto.timeSlots[1]]],
  ])('từ chối khung giờ %s', async (_label, timeSlots) => {
    await expect(
      service.updateRules({ ...dto, timeSlots }),
    ).rejects.toMatchObject(withCode('INVALID_TIME_SLOTS'));
    expect(transaction).not.toHaveBeenCalled();
  });

  it('từ chối mức giảm khiến vé rẻ nhất còn 0 đồng', async () => {
    await expect(
      service.updateRules({ ...dto, childDiscount: 75000 }),
    ).rejects.toMatchObject(withCode('PRICE_TOO_LOW'));
    expect(transaction).not.toHaveBeenCalled();
  });

  it('lưu khi mọi mức hợp lệ', async () => {
    await expect(service.updateRules(dto)).resolves.toMatchObject({
      success: true,
    });
    expect(transaction).toHaveBeenCalledTimes(1);
  });

  it('báo rõ khi ngày lễ đã có', async () => {
    repository.save.mockRejectedValue(
      new QueryFailedError(
        '',
        [],
        Object.assign(new Error(), { code: '23505' }),
      ),
    );
    await expect(
      service.addHoliday({ date: '2027-01-01', name: 'Tết' }),
    ).rejects.toMatchObject(withCode('HOLIDAY_EXISTS'));
  });
});
