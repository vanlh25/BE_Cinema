import { EventEmitter2 } from '@nestjs/event-emitter';
import { DataSource } from 'typeorm';
import { CreateShowtimeDto, UpdateShowtimeDto } from './dto/showtime.dto';
import { EShowtimeStatus } from './enums/EShowTimeStatus.enum';
import { ShowtimeImpactService } from './showtime-impact.service';
import { ShowtimeService } from './showtime.service';

const HOUR = 3_600_000;

describe('ShowtimeService.update', () => {
  let showtime: Record<string, unknown>;
  let orderCount: number;
  const save = jest.fn((_entity: unknown, data: unknown) =>
    Promise.resolve(data),
  );
  const upsert = jest.fn();
  const emit = jest.fn();
  const manager = {
    save,
    upsert,
    find: () => Promise.resolve([{ id: 1 }, { id: 2 }]),
  };
  const dataSource = {
    transaction: (run: (m: unknown) => unknown) => run(manager),
    query: () =>
      Promise.resolve([{ orderCount: String(orderCount), seatCount: '3' }]),
  } as unknown as DataSource;
  const noConflict = {
    where: jest.fn().mockReturnThis(),
    andWhere: jest.fn().mockReturnThis(),
    setParameters: jest.fn().mockReturnThis(),
    getOne: () => Promise.resolve(null),
  };
  const repository = {
    findOne: () => Promise.resolve(showtime),
    createQueryBuilder: () => noConflict,
  };
  const emitter = { emit } as unknown as EventEmitter2;
  const service = new ShowtimeService(
    ...([
      repository,
      {},
      {},
      {},
      {},
      dataSource,
      { del: jest.fn() },
      emitter,
      new ShowtimeImpactService(dataSource, emitter),
    ] as unknown as ConstructorParameters<typeof ShowtimeService>),
  );
  const inHours = (hours: number) => new Date(Date.now() + hours * HOUR);
  const update = (dto: UpdateShowtimeDto) => service.update(1, dto);
  const code = (value: string) => ({ response: { error: { code: value } } });

  beforeEach(() => {
    jest.clearAllMocks();
    orderCount = 0;
    showtime = {
      id: 1,
      roomId: 2,
      status: EShowtimeStatus.SCHEDULED,
      preShowMinutes: 10,
      postMovieBufferMinutes: 15,
      publicStartTime: inHours(24),
      roomReleaseTime: inHours(27),
      movie: { title: 'Phim', durationMinutes: 100 },
    };
  });

  it.each([EShowtimeStatus.CANCELLED, EShowtimeStatus.COMPLETED])(
    'never reopens a %s showtime',
    async (status) => {
      showtime.status = status;
      await expect(
        update({ status: EShowtimeStatus.SCHEDULED, isConfirmed: true }),
      ).rejects.toMatchObject(code('SHOWTIME_CLOSED'));
      expect(save).not.toHaveBeenCalled();
    },
  );

  it.each([EShowtimeStatus.COMPLETED, EShowtimeStatus.ACTIVE])(
    'rejects %s before the showtime starts',
    async (status) => {
      await expect(update({ status })).rejects.toMatchObject(
        code('SHOWTIME_STATUS_INVALID'),
      );
    },
  );

  it('asks for confirmation before cancelling a showtime with orders', async () => {
    orderCount = 2;
    await expect(
      update({ status: EShowtimeStatus.CANCELLED }),
    ).rejects.toMatchObject(code('CONFIRMATION_REQUIRED'));
    expect(save).not.toHaveBeenCalled();
    await update({ status: EShowtimeStatus.CANCELLED, isConfirmed: true });
    expect(emit).toHaveBeenCalledWith(
      'showtime.cancelled',
      expect.objectContaining({ showtimeId: 1 }),
    );
    expect(upsert).not.toHaveBeenCalled();
  });

  it('cancels an empty showtime without asking', async () => {
    await expect(
      update({ status: EShowtimeStatus.CANCELLED }),
    ).resolves.toMatchObject({ success: true });
  });

  it('lets every order choose again when the time changes', async () => {
    orderCount = 2;
    const publicStartTime = inHours(30).toISOString();
    await expect(update({ publicStartTime })).rejects.toMatchObject(
      code('CONFIRMATION_REQUIRED'),
    );
    await update({ publicStartTime, isConfirmed: true });
    expect(upsert).toHaveBeenCalledWith(
      expect.anything(),
      [
        expect.objectContaining({ bookingId: 1, choice: 'PENDING' }),
        expect.objectContaining({ bookingId: 2 }),
      ],
      ['bookingId'],
    );
    expect(emit).toHaveBeenCalledWith(
      'showtime.changed',
      expect.objectContaining({ showtimeId: 1 }),
    );
  });

  it('does not move a showtime that already started', async () => {
    showtime.publicStartTime = inHours(-1);
    showtime.status = EShowtimeStatus.ACTIVE;
    await expect(
      update({ publicStartTime: inHours(5).toISOString(), isConfirmed: true }),
    ).rejects.toMatchObject(code('SHOWTIME_ALREADY_STARTED'));
  });

  describe('create', () => {
    let movie: Record<string, unknown>;
    let room: Record<string, unknown>;
    const update = jest.fn();
    const createService = new ShowtimeService(
      ...([
        { ...repository, create: (data: unknown) => data },
        { findOne: () => Promise.resolve(movie) },
        { findOne: () => Promise.resolve(room) },
        {},
        {},
        {
          transaction: (run: (m: unknown) => unknown) => run({ save, update }),
        },
        { del: jest.fn() },
        emitter,
        new ShowtimeImpactService(dataSource, emitter),
      ] as unknown as ConstructorParameters<typeof ShowtimeService>),
    );
    const day = (offset: number) =>
      inHours(offset * 24)
        .toISOString()
        .slice(0, 10);
    const create = (extra: object = {}) =>
      createService.create({
        movieId: 1,
        roomId: 2,
        publicStartTime: inHours(48).toISOString(),
        format: 'FORMAT_2D',
        ...extra,
      } as CreateShowtimeDto);

    beforeEach(() => {
      update.mockClear();
      movie = {
        id: 1,
        title: 'Phim',
        durationMinutes: 100,
        status: 'NOW_SHOWING',
        releaseDate: day(-10),
        screeningEndDate: null,
      };
      room = {
        id: 2,
        roomType: 'STANDARD',
        status: 'ACTIVE',
        cinema: { status: 'ACTIVE' },
      };
    });

    it('needs an explicit early-screening choice before the release date', async () => {
      movie.releaseDate = day(10);
      await expect(create()).rejects.toMatchObject(
        code('EARLY_SCREENING_REQUIRED'),
      );
      await expect(create({ isEarlyScreening: true })).resolves.toMatchObject({
        data: { isEarlyScreening: true },
      });
    });

    it('does not label a normal showtime as early even when the box is ticked', async () => {
      await expect(create({ isEarlyScreening: true })).resolves.toMatchObject({
        data: { isEarlyScreening: false },
      });
    });

    it('rejects a format the room cannot play and a suspended cinema', async () => {
      await expect(create({ format: 'IMAX' })).rejects.toMatchObject(
        code('FORMAT_ROOM_MISMATCH'),
      );
      room.roomType = 'IMAX';
      await expect(create()).rejects.toMatchObject(
        code('FORMAT_ROOM_MISMATCH'),
      );
      room.cinema = { status: 'MAINTENANCE' };
      await expect(create({ format: 'IMAX' })).rejects.toMatchObject(
        code('CINEMA_NOT_ACTIVE'),
      );
    });

    it.each([
      [-10, 'NOW_SHOWING'],
      [10, 'COMING_SOON'],
    ])(
      'reopens a stopped movie after confirmation (release %i days away)',
      async (offset, status) => {
        movie = { ...movie, status: 'STOPPED', releaseDate: day(offset) };
        await expect(create({ isEarlyScreening: true })).rejects.toMatchObject(
          code('CONFIRMATION_REQUIRED'),
        );
        await create({ isEarlyScreening: true, isConfirmed: true });
        expect(update).toHaveBeenCalledWith(
          expect.anything(),
          { id: 1 },
          { status },
        );
      },
    );
  });
});
