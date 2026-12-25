import {
  EBookingSource,
  EBookingStatus,
} from '../../booking/enums/booking.enum';
import { IAuthenticatedUser } from '../../../core/security/jwt/jwt-payload.interface';
import { Booking } from '../../booking/entities/booking.entity';
import { EUserRole } from '../../users/enums/user.enum';
import { ScheduleChange } from '../entities/schedule-change.entity';
import { EScheduleAction, EScheduleChoice } from '../enums/payment.enum';
import { resolveChoiceDeadline } from '../utils/record-schedule-change';
import { ScheduleChangeService } from './schedule-change.service';

const HOUR = 3_600_000;

describe('schedule changes', () => {
  describe('deadline', () => {
    const now = new Date('2030-01-01T00:00:00Z');
    const at = (hours: number) => new Date(now.getTime() + hours * HOUR);

    it.each([
      ['two hours before the old time when the show moves later', 10, 20, 8],
      ['two hours before the new time when the show moves earlier', 20, 10, 8],
      ['the new start when it is changed at the last minute', 1, 5, 5],
    ])('is %s', (_name, oldStart, newStart, expected) => {
      expect(resolveChoiceDeadline(at(oldStart), at(newStart), now)).toEqual(
        at(expected),
      );
    });
  });

  describe('choose', () => {
    let booking: Record<string, unknown>;
    let change: Record<string, unknown> | null;
    let cinemaId: number;
    const manager = { findOne: jest.fn(), update: jest.fn(), count: jest.fn() };
    const refund = { closeBooking: jest.fn(), releaseClosedSeats: jest.fn() };
    const service = new ScheduleChangeService(
      ...([
        {},
        { transaction: (run: (m: unknown) => unknown) => run(manager) },
        refund,
        {},
        {},
      ] as unknown as ConstructorParameters<typeof ScheduleChangeService>),
    );
    const user = (id: number, role = EUserRole.CUSTOMER) =>
      ({ id, role, cinemaId: 4 }) as IAuthenticatedUser;
    const code = (value: string) => ({ response: { error: { code: value } } });

    beforeEach(() => {
      jest.resetAllMocks();
      cinemaId = 4;
      booking = {
        id: 1,
        userId: 9,
        status: EBookingStatus.PAID,
        source: EBookingSource.ONLINE,
      };
      change = {
        id: 3,
        choice: EScheduleChoice.PENDING,
        deadline: new Date(Date.now() + HOUR),
      };
      manager.count.mockResolvedValue(0);
      manager.findOne.mockImplementation((entity: unknown) =>
        Promise.resolve(
          entity === Booking
            ? booking
            : entity === ScheduleChange
              ? change
              : { room: { cinemaId } },
        ),
      );
      refund.closeBooking.mockResolvedValue({ booking, seatIds: [1] });
    });

    it('keeps the ticket without touching money', async () => {
      await service.choose(1, user(9), EScheduleAction.KEEP);
      expect(manager.update).toHaveBeenCalledWith(
        ScheduleChange,
        { id: 3 },
        expect.objectContaining({ choice: 'KEPT' }),
      );
      expect(refund.closeBooking).not.toHaveBeenCalled();
    });

    it('closes the order and frees the seats when the customer wants a refund', async () => {
      await service.choose(1, user(9), EScheduleAction.REFUND);
      expect(refund.closeBooking).toHaveBeenCalledWith(
        manager,
        booking,
        'SCHEDULE_CHANGED',
      );
      expect(refund.releaseClosedSeats).toHaveBeenCalled();
    });

    it('rejects late, repeated and unrelated choices', async () => {
      change = { ...change, deadline: new Date(Date.now() - 1) };
      await expect(
        service.choose(1, user(9), EScheduleAction.REFUND),
      ).rejects.toMatchObject(code('SCHEDULE_CHOICE_EXPIRED'));
      change = { ...change, choice: EScheduleChoice.KEPT };
      await expect(
        service.choose(1, user(9), EScheduleAction.REFUND),
      ).rejects.toMatchObject(code('SCHEDULE_CHOICE_CLOSED'));
      change = null;
      await expect(
        service.choose(1, user(9), EScheduleAction.REFUND),
      ).rejects.toMatchObject(code('SCHEDULE_CHOICE_CLOSED'));
    });

    it('does not refund an order with a checked-in ticket', async () => {
      manager.count.mockResolvedValue(1);
      await expect(
        service.choose(1, user(9), EScheduleAction.REFUND),
      ).rejects.toMatchObject(code('TICKET_ALREADY_USED'));
      expect(refund.closeBooking).not.toHaveBeenCalled();
    });

    it('blocks other customers, and staff on online orders', async () => {
      await expect(
        service.choose(1, user(8), EScheduleAction.REFUND),
      ).rejects.toMatchObject(code('FORBIDDEN'));
      await expect(
        service.choose(1, user(5, EUserRole.STAFF), EScheduleAction.REFUND),
      ).rejects.toMatchObject(code('FORBIDDEN'));
      booking.source = EBookingSource.OFFLINE;
      await expect(
        service.choose(1, user(5, EUserRole.STAFF), EScheduleAction.KEEP),
      ).resolves.toMatchObject({ success: true });
      // Đơn tại quầy của rạp khác cũng không được đụng tới
      cinemaId = 9;
      await expect(
        service.choose(1, user(5, EUserRole.STAFF), EScheduleAction.KEEP),
      ).rejects.toMatchObject(code('FORBIDDEN'));
    });
  });
});
