import { ConfigService } from '@nestjs/config';
import { OAuth2Client } from 'google-auth-library';
import { EUserStatus } from '../users/enums/user.enum';
import { AuthService } from './auth.service';
import { GoogleIdentityService } from './google-identity.service';

const config = (clientId?: string) =>
  ({ get: () => clientId }) as unknown as ConfigService;

describe('GoogleIdentityService', () => {
  const verifyIdToken = jest.spyOn(
    OAuth2Client.prototype,
    'verifyIdToken',
  ) as unknown as jest.Mock;
  const googleReturns = (payload: object) =>
    verifyIdToken.mockResolvedValue({ getPayload: () => payload });
  const service = new GoogleIdentityService(config('client-1'));

  it('is off without a client id', async () => {
    await expect(
      new GoogleIdentityService(config()).verify('x'),
    ).rejects.toMatchObject({ status: 503 });
  });

  it('only accepts tokens made for this website', async () => {
    googleReturns({
      sub: '1',
      email: 'A@Gmail.com',
      email_verified: true,
      name: 'An',
    });
    await expect(service.verify('x')).resolves.toEqual({
      googleId: '1',
      email: 'a@gmail.com',
      fullName: 'An',
    });
    expect(verifyIdToken).toHaveBeenCalledWith({
      idToken: 'x',
      audience: 'client-1',
    });

    verifyIdToken.mockRejectedValue(new Error('Wrong recipient'));
    await expect(service.verify('x')).rejects.toMatchObject({ status: 401 });
  });

  it.each([
    ['an unverified email', { email: 'a@gmail.com', email_verified: false }],
    [
      'an outside email Google does not manage',
      { email: 'a@yahoo.com', email_verified: true },
    ],
    [
      'an address that only looks like Gmail',
      { email: 'a@notgmail.com', email_verified: true },
    ],
  ])('rejects %s', async (_name, payload) => {
    googleReturns({ sub: '1', ...payload });
    await expect(service.verify('x')).rejects.toMatchObject({ status: 400 });
  });
});

describe('AuthService.loginWithGoogle', () => {
  const profile = { googleId: 'g-1', email: 'a@gmail.com', fullName: 'An' };
  const update = jest.fn();
  const managerUpdate = jest.fn();
  let byGoogleId: object | null;
  let byEmail: object | null;
  const service = new AuthService(
    ...([
      { sign: () => 'token' },
      { get: () => 'secret' },
      {
        update,
        create: (data: object) => data,
        createQueryBuilder: () => {
          let isGoogleLookup = false;
          const builder = {
            addSelect: () => builder,
            where: (sql: string) => {
              isGoogleLookup = sql.includes('googleId');
              return builder;
            },
            getOne: () =>
              Promise.resolve(isGoogleLookup ? byGoogleId : byEmail),
          };
          return builder;
        },
        manager: {
          transaction: (run: (manager: object) => unknown) =>
            run({
              save: (_entity: unknown, user: object) =>
                Promise.resolve({ id: 50, ...user }),
              update: managerUpdate,
            }),
        },
      },
      {},
      { saveRefreshToken: jest.fn() },
      { emit: jest.fn() },
    ] as unknown as ConstructorParameters<typeof AuthService>),
  );
  const existing = {
    id: 9,
    email: 'a@gmail.com',
    status: EUserStatus.ACTIVE,
    googleId: null,
  };

  beforeEach(() => {
    jest.clearAllMocks();
    byGoogleId = null;
    byEmail = null;
  });

  it('links an existing account with the same email', async () => {
    byEmail = existing;
    const session = await service.loginWithGoogle(profile);
    expect(session.response.data?.user.id).toBe(9);
    expect(update).toHaveBeenCalledWith({ id: 9 }, { googleId: 'g-1' });
  });

  it('creates a customer and moves their guest orders in', async () => {
    const session = await service.loginWithGoogle(profile);
    expect(session.response.data?.user).toMatchObject({
      id: 50,
      role: 'CUSTOMER',
    });
    expect(managerUpdate).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ guestEmail: 'a@gmail.com' }),
      { userId: 50 },
    );
  });

  it('blocks locked accounts and emails tied to another Google account', async () => {
    byEmail = { ...existing, status: EUserStatus.BLOCKED };
    await expect(service.loginWithGoogle(profile)).rejects.toMatchObject({
      status: 403,
    });
    byEmail = { ...existing, googleId: 'g-other' };
    await expect(service.loginWithGoogle(profile)).rejects.toMatchObject({
      status: 409,
    });
    expect(update).not.toHaveBeenCalled();
  });
});
