import { EUserRole } from '../../../module/users/enums/user.enum';
import {
  assertCinemaScope,
  canOperateCinema,
  getStaffCinemaId,
} from './staff-scope';

describe('staff cinema scope', () => {
  const admin = { role: EUserRole.ADMIN };
  const staff = { role: EUserRole.STAFF, cinemaId: 3 };
  const customer = { role: EUserRole.CUSTOMER };

  it('limits staff to their own cinema and leaves admins free', () => {
    expect(getStaffCinemaId(admin)).toBeNull();
    expect(getStaffCinemaId(staff)).toBe(3);
    expect(() => assertCinemaScope(admin, 9)).not.toThrow();
    expect(() => assertCinemaScope(staff, 3)).not.toThrow();
    expect(() => assertCinemaScope(staff, 9)).toThrow();
    expect(() => assertCinemaScope(staff, undefined)).toThrow();
  });

  it('blocks staff without a cinema instead of showing everything', () => {
    expect(() =>
      getStaffCinemaId({ role: EUserRole.STAFF, cinemaId: null }),
    ).toThrow();
    expect(
      canOperateCinema({ role: EUserRole.STAFF, cinemaId: null }, undefined),
    ).toBe(false);
  });

  it('never treats a customer as an operator', () => {
    expect(canOperateCinema(customer, 3)).toBe(false);
  });
});
