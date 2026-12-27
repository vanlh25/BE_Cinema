import { HttpStatus } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { getDataSourceToken, getRepositoryToken } from '@nestjs/typeorm';
import { SeatHold } from '../booking/entities/seat-hold.entity';
import { CloudinaryService } from '../cloudinary/cloudinary.service';
import { RedisService } from '../redis/redis.service';
import { ShowtimeImpactService } from '../showtime/showtime-impact.service';
import { Showtime } from '../showtime/entities/showtime.entity';
import { Ticket } from '../ticket/entities/ticket.entity';
import { CinemaService } from './cinema.service';
import { Cinema } from './entities/cinema.entity';
import { RoomTypeConfig } from './entities/room-type-config.entity';
import { Room } from './entities/room.entity';
import { Seat } from './entities/seat.entity';
import { ESeatStatus } from './enums/cinema.enum';

describe('CinemaService - updateSeatStatus', () => {
  let service: CinemaService;
  let seatRepoMock: { findOne: jest.Mock; save: jest.Mock };
  let ticketQbMock: {
    innerJoin: jest.Mock;
    where: jest.Mock;
    andWhere: jest.Mock;
    getCount: jest.Mock;
  };
  let holdQbMock: {
    innerJoin: jest.Mock;
    where: jest.Mock;
    andWhere: jest.Mock;
    getCount: jest.Mock;
  };

  const impactMock = {
    findUpcoming: jest.fn(),
    assertCancelConfirmed: jest.fn(),
    cancelInTransaction: jest.fn(),
    announceCancelled: jest.fn(),
  };

  beforeEach(async () => {
    seatRepoMock = {
      findOne: jest.fn(),
      save: jest.fn((entity: Seat) => Promise.resolve(entity)),
    };
    ticketQbMock = {
      innerJoin: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      getCount: jest.fn().mockResolvedValue(0),
    };
    holdQbMock = {
      innerJoin: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      getCount: jest.fn().mockResolvedValue(0),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        CinemaService,
        { provide: getRepositoryToken(Cinema), useValue: {} },
        { provide: getRepositoryToken(Room), useValue: {} },
        { provide: getRepositoryToken(Seat), useValue: seatRepoMock },
        { provide: getRepositoryToken(RoomTypeConfig), useValue: {} },
        { provide: getRepositoryToken(Showtime), useValue: {} },
        {
          provide: getRepositoryToken(Ticket),
          useValue: { createQueryBuilder: jest.fn(() => ticketQbMock) },
        },
        {
          provide: getRepositoryToken(SeatHold),
          useValue: { createQueryBuilder: jest.fn(() => holdQbMock) },
        },
        { provide: getDataSourceToken(), useValue: {} },
        { provide: RedisService, useValue: { del: jest.fn() } },
        { provide: ShowtimeImpactService, useValue: impactMock },
        { provide: CloudinaryService, useValue: {} },
      ],
    }).compile();

    service = module.get<CinemaService>(CinemaService);
  });

  it('báo lỗi 404 khi ghế không thuộc phòng chiếu yêu cầu', async () => {
    seatRepoMock.findOne.mockResolvedValue(null);

    await expect(
      service.updateSeatStatus(10, 999, ESeatStatus.MAINTENANCE),
    ).rejects.toMatchObject({
      status: HttpStatus.NOT_FOUND,
      response: { error: { code: 'SEAT_NOT_FOUND' } },
    });
  });

  it('chặn chuyển ghế sang bảo trì khi đã có vé ACTIVE ở suất chiếu sắp tới', async () => {
    seatRepoMock.findOne.mockResolvedValue({
      id: 42,
      roomId: 10,
      row: 'C',
      number: 5,
      label: 'C5',
      status: ESeatStatus.EMPTY,
    });
    ticketQbMock.getCount.mockResolvedValue(1);

    await expect(
      service.updateSeatStatus(10, 42, ESeatStatus.MAINTENANCE),
    ).rejects.toMatchObject({
      status: HttpStatus.CONFLICT,
      response: { error: { code: 'SEAT_IN_USE' } },
    });
    expect(seatRepoMock.save).not.toHaveBeenCalled();
  });

  it('chặn chuyển ghế sang bảo trì khi đang có lượt giữ ghế còn hạn ở suất sắp tới', async () => {
    seatRepoMock.findOne.mockResolvedValue({
      id: 43,
      roomId: 10,
      row: 'C',
      number: 6,
      label: 'C6',
      status: ESeatStatus.EMPTY,
    });
    holdQbMock.getCount.mockResolvedValue(1);

    await expect(
      service.updateSeatStatus(10, 43, ESeatStatus.MAINTENANCE),
    ).rejects.toMatchObject({
      status: HttpStatus.CONFLICT,
      response: { error: { code: 'SEAT_IN_USE' } },
    });
  });

  it('chuyển ghế trống sang bảo trì thành công khi chưa phát sinh vé hay giữ ghế', async () => {
    seatRepoMock.findOne.mockResolvedValue({
      id: 44,
      roomId: 10,
      row: 'D',
      number: 4,
      label: 'D4',
      status: ESeatStatus.EMPTY,
    });

    const result = await service.updateSeatStatus(
      10,
      44,
      ESeatStatus.MAINTENANCE,
    );

    expect(result.success).toBe(true);
    expect(result.data?.status).toBe(ESeatStatus.MAINTENANCE);
    expect(seatRepoMock.save).toHaveBeenCalledWith(
      expect.objectContaining({ id: 44, status: ESeatStatus.MAINTENANCE }),
    );
  });

  it('cho phép mở lại ghế từ bảo trì về hoạt động mà không cần chặn xung đột', async () => {
    seatRepoMock.findOne.mockResolvedValue({
      id: 44,
      roomId: 10,
      row: 'D',
      number: 4,
      label: 'D4',
      status: ESeatStatus.MAINTENANCE,
    });

    const result = await service.updateSeatStatus(10, 44, ESeatStatus.EMPTY);

    expect(result.success).toBe(true);
    expect(result.data?.status).toBe(ESeatStatus.EMPTY);
    expect(ticketQbMock.getCount).not.toHaveBeenCalled();
    expect(holdQbMock.getCount).not.toHaveBeenCalled();
  });
});
