import { Repository } from 'typeorm';
import { IAuthenticatedUser } from '../../core/security/jwt/jwt-payload.interface';
import { EUserRole, EUserStatus } from '../users/enums/user.enum';
import { ConcessionHandoverService } from './concession-handover.service';
import { Booking } from './entities/booking.entity';

describe('ConcessionHandoverService', () => {
  const findOne = jest.fn();
  const update = jest.fn();
  const service = new ConcessionHandoverService({
    findOne,
    update,
  } as unknown as Repository<Booking>);
  const staff: IAuthenticatedUser = {
    id: 7,
    email: 's@example.com',
    fullName: 'NV',
    role: EUserRole.STAFF,
    status: EUserStatus.ACTIVE,
    loyaltyPoints: 0,
    cinemaId: 5,
  };
  const order = {
    id: 1,
    status: 'PAID',
    showtime: { room: { cinemaId: 5 } },
    bookingConcessions: [{ id: 1 }],
  };

  beforeEach(() => update.mockReset().mockResolvedValue({ affected: 1 }));

  it('giao một lần, lần sau bị từ chối', async () => {
    findOne.mockResolvedValue(order);
    await expect(service.deliver(1, staff)).resolves.toMatchObject({
      success: true,
    });
    update.mockResolvedValue({ affected: 0 });
    await expect(service.deliver(1, staff)).rejects.toMatchObject({
      response: { error: { code: 'CONCESSIONS_ALREADY_DELIVERED' } },
    });
  });

  it.each([
    ['OTHER_CINEMA', { showtime: { room: { cinemaId: 6 } } }],
    ['NO_CONCESSIONS', { bookingConcessions: [] }],
    ['BOOKING_NOT_PAID', { status: 'CANCELLED' }],
  ])('từ chối %s', async (code, change) => {
    findOne.mockResolvedValue({ ...order, ...change });
    await expect(service.deliver(1, staff)).rejects.toMatchObject({
      response: { error: { code } },
    });
    expect(update).not.toHaveBeenCalled();
  });
});
