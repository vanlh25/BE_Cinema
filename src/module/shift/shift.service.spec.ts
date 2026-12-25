import { DataSource, EntityManager, Repository } from 'typeorm';
import { IAuthenticatedUser } from '../../core/security/jwt/jwt-payload.interface';
import { Cinema } from '../cinema/entities/cinema.entity';
import { Payment } from '../payment/entities/payment.entity';
import { EUserRole, EUserStatus } from '../users/enums/user.enum';
import { CounterShift } from './entities/counter-shift.entity';
import { ShiftService } from './shift.service';

describe('ShiftService', () => {
  const staff: IAuthenticatedUser = {
    id: 7,
    email: 'staff@example.com',
    fullName: 'Nhân viên',
    role: EUserRole.STAFF,
    status: EUserStatus.ACTIVE,
    loyaltyPoints: 0,
    cinemaId: 5,
  };
  let shift: Record<string, unknown>;
  const update = jest.fn();
  const insertResult = jest.fn();
  const values = jest.fn();
  const rows = [
    { shiftId: 3, method: 'CASH', count: '2', total: '300000' },
    { shiftId: 3, method: 'CARD', count: '1', total: '90000' },
  ];
  const sumBuilder: Record<string, jest.Mock> = {
    getRawMany: jest.fn().mockResolvedValue(rows),
  };
  for (const name of ['select', 'addSelect', 'where', 'groupBy', 'addGroupBy'])
    sumBuilder[name] = jest.fn().mockReturnValue(sumBuilder);
  const insertBuilder: Record<string, jest.Mock> = {
    execute: insertResult,
    values,
  };
  for (const name of ['insert', 'orIgnore', 'returning'])
    insertBuilder[name] = jest.fn().mockReturnValue(insertBuilder);

  const manager = {
    findOne: jest.fn(() => Promise.resolve(shift)),
    update,
    createQueryBuilder: () => sumBuilder,
  };
  const service = new ShiftService(
    {
      findOne: () => Promise.resolve(shift),
      findOneOrFail: () => Promise.resolve(shift),
      createQueryBuilder: () => insertBuilder,
    } as unknown as Repository<CounterShift>,
    { manager } as unknown as Repository<Payment>,
    { exists: () => Promise.resolve(true) } as unknown as Repository<Cinema>,
    {
      transaction: (run: (m: unknown) => unknown) => run(manager),
    } as unknown as DataSource,
  );
  const lock = (cinemaId: number) =>
    service.lockOpenShift(manager as unknown as EntityManager, 7, cinemaId);

  beforeEach(() => {
    update.mockReset();
    values.mockReset().mockReturnValue(insertBuilder);
    shift = {
      id: 3,
      staffId: 7,
      cinemaId: 5,
      openingCash: 500000,
      closedAt: null,
      countedCash: null,
      staff: { fullName: 'Nhân viên' },
      cinema: { name: 'Rạp' },
    };
    update.mockImplementation((_e: unknown, _w: unknown, data: object) =>
      Object.assign(shift, data),
    );
  });

  it('tiền mặt phải có gồm tiền đầu ca và tiền mặt đã thu, không gồm thẻ', async () => {
    const { data } = await service.getCurrentShift(7);
    expect(data).toMatchObject({
      orderCount: 3,
      cashTotal: 300000,
      cardTotal: 90000,
      expectedCash: 800000,
      difference: null,
    });
  });

  it('lệch tiền thì phải ghi lý do mới chốt được', async () => {
    await expect(
      service.closeShift(3, staff, { countedCash: 790000 }),
    ).rejects.toMatchObject({
      response: { error: { code: 'SHIFT_NOTE_REQUIRED' } },
    });
    expect(update).not.toHaveBeenCalled();
    const { data } = await service.closeShift(3, staff, {
      countedCash: 790000,
      note: 'Thối nhầm',
    });
    expect(data).toMatchObject({ difference: -10000, note: 'Thối nhầm' });
  });

  it('đủ tiền thì không cần ghi chú, chốt rồi không chốt lại được', async () => {
    await service.closeShift(3, staff, { countedCash: 800000 });
    await expect(
      service.closeShift(3, staff, { countedCash: 800000 }),
    ).rejects.toMatchObject({ response: { error: { code: 'SHIFT_CLOSED' } } });
  });

  it('không chốt được ca của người khác, trừ quản lý', async () => {
    await expect(
      service.closeShift(3, { ...staff, id: 8 }, { countedCash: 800000 }),
    ).rejects.toMatchObject({ response: { error: { code: 'FORBIDDEN' } } });
    await expect(
      service.closeShift(
        3,
        { ...staff, id: 1, role: EUserRole.ADMIN },
        { countedCash: 800000 },
      ),
    ).resolves.toMatchObject({ success: true });
  });

  it('nhân viên luôn mở ca ở rạp mình và chỉ có một ca mở', async () => {
    insertResult.mockResolvedValueOnce({ raw: [{ id: 3 }] });
    await service.openShift(staff, { openingCash: 500000, cinemaId: 9 });
    expect(values).toHaveBeenCalledWith({
      staffId: 7,
      cinemaId: 5,
      openingCash: 500000,
    });
    insertResult.mockResolvedValueOnce({ raw: [] });
    await expect(
      service.openShift(staff, { openingCash: 0 }),
    ).rejects.toMatchObject({
      response: { error: { code: 'SHIFT_ALREADY_OPEN' } },
    });
  });

  it('chỉ ghi khoản thu vào ca đang mở ở đúng rạp', async () => {
    await expect(lock(5)).resolves.toBe(3);
    await expect(lock(6)).rejects.toMatchObject({
      response: { error: { code: 'SHIFT_WRONG_CINEMA' } },
    });
    manager.findOne.mockResolvedValueOnce(null as never);
    await expect(lock(5)).rejects.toMatchObject({
      response: { error: { code: 'SHIFT_REQUIRED' } },
    });
  });
});
