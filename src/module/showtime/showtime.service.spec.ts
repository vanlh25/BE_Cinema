import { EventEmitter2 } from '@nestjs/event-emitter';
import { DataSource } from 'typeorm';
import { UpdateShowtimeDto } from './dto/showtime.dto';
import { EShowtimeStatus } from './enums/EShowTimeStatus.enum';
import { ShowtimeImpactService } from './showtime-impact.service';
import { ShowtimeService } from './showtime.service';

const HOUR = 3_600_000;

describe('ShowtimeService.update', () => {
  let showtime: Record<string, unknown>;
  let orderCount: number;
  const save = jest.fn((_entity: unknown, data: unknown) => Promise.resolve(data));
  const upsert = jest.fn();
  const emit = jest.fn();
  const manager = { save, upsert, find: () => Promise.resolve([{ id: 1 }, { id: 2 }]) };
  const dataSource = {
    transaction: (run: (m: unknown) => unknown) => run(manager),
    query: () => Promise.resolve([{ orderCount: String(orderCount), seatCount: '3' }]),
  } as unknown as DataSource;
  const noConflict = {
    where: jest.fn().mockReturnThis(), andWhere: jest.fn().mockReturnThis(),
    setParameters: jest.fn().mockReturnThis(), getOne: () => Promise.resolve(null),
  };
  const repository = {
    findOne: () => Promise.resolve(showtime),
    createQueryBuilder: () => noConflict,
  };
  const emitter = { emit } as unknown as EventEmitter2;
  const service = new ShowtimeService(
    ...([
      repository, {}, {}, {}, {}, {}, dataSource, { del: jest.fn() }, emitter,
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
      id: 1, roomId: 2, status: EShowtimeStatus.SCHEDULED, preShowMinutes: 10, postMovieBufferMinutes: 15,
      publicStartTime: inHours(24), roomReleaseTime: inHours(27), movie: { title: 'Phim', durationMinutes: 100 },
    };
  });

  it.each([EShowtimeStatus.CANCELLED, EShowtimeStatus.COMPLETED])('never reopens a %s showtime', async (status) => {
    showtime.status = status;
    await expect(update({ status: EShowtimeStatus.SCHEDULED, isConfirmed: true })).rejects.toMatchObject(code('SHOWTIME_CLOSED'));
    expect(save).not.toHaveBeenCalled();
  });

  it.each([EShowtimeStatus.COMPLETED, EShowtimeStatus.ACTIVE])('rejects %s before the showtime starts', async (status) => {
    await expect(update({ status })).rejects.toMatchObject(code('SHOWTIME_STATUS_INVALID'));
  });

  it('asks for confirmation before cancelling a showtime with orders', async () => {
    orderCount = 2;
    await expect(update({ status: EShowtimeStatus.CANCELLED })).rejects.toMatchObject(code('CONFIRMATION_REQUIRED'));
    expect(save).not.toHaveBeenCalled();
    await update({ status: EShowtimeStatus.CANCELLED, isConfirmed: true });
    expect(emit).toHaveBeenCalledWith('showtime.cancelled', expect.objectContaining({ showtimeId: 1 }));
    expect(upsert).not.toHaveBeenCalled();
  });

  it('cancels an empty showtime without asking', async () => {
    await expect(update({ status: EShowtimeStatus.CANCELLED })).resolves.toMatchObject({ success: true });
  });

  it('lets every order choose again when the time changes', async () => {
    orderCount = 2;
    const publicStartTime = inHours(30).toISOString();
    await expect(update({ publicStartTime })).rejects.toMatchObject(code('CONFIRMATION_REQUIRED'));
    await update({ publicStartTime, isConfirmed: true });
    expect(upsert).toHaveBeenCalledWith(
      expect.anything(),
      [expect.objectContaining({ bookingId: 1, choice: 'PENDING' }), expect.objectContaining({ bookingId: 2 })],
      ['bookingId'],
    );
    expect(emit).toHaveBeenCalledWith('showtime.changed', expect.objectContaining({ showtimeId: 1 }));
  });

  it('does not move a showtime that already started', async () => {
    showtime.publicStartTime = inHours(-1);
    showtime.status = EShowtimeStatus.ACTIVE;
    await expect(update({ publicStartTime: inHours(5).toISOString(), isConfirmed: true })).rejects.toMatchObject(code('SHOWTIME_ALREADY_STARTED'));
  });
});
