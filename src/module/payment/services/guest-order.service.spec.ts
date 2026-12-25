import { DataSource } from 'typeorm';
import { RedisService } from '../../redis/redis.service';
import { GuestOrderService } from './guest-order.service';
import { ScheduleChangeService } from './schedule-change.service';
import { TicketEmailService } from './ticket-email.service';

describe('GuestOrderService', () => {
  const findOne = jest.fn();
  const redis = { get: jest.fn(), incrementWithTtl: jest.fn() };
  const choose = jest.fn();
  const resendVerified = jest.fn();
  const service = new GuestOrderService(
    {
      getRepository: () => ({ findOne, find: jest.fn().mockResolvedValue([]) }),
    } as unknown as DataSource,
    redis as unknown as RedisService,
    { choose } as unknown as ScheduleChangeService,
    { resendVerified } as unknown as TicketEmailService,
  );
  const order = {
    id: 5,
    bookingCode: 'BK-1',
    status: 'PAID',
    guestSessionId: 'g_a',
    showtime: {
      movie: { title: 'Phim' },
      room: { name: 'P1', cinema: { name: 'Rạp', address: 'Đường' } },
    },
    bookingConcessions: [],
    tickets: [
      {
        id: 2,
        seat: { label: 'A2' },
        status: 'USED',
        isCheckedIn: true,
        qrCode: 'TKT-2',
      },
      {
        id: 1,
        seat: { label: 'A1' },
        status: 'ACTIVE',
        isCheckedIn: false,
        qrCode: 'TKT-1',
      },
    ],
  };
  const dto = { bookingCode: 'BK-1', contact: '+84 901 234 567' };

  beforeEach(() => {
    jest.clearAllMocks();
    redis.get.mockResolvedValue(null);
    findOne.mockResolvedValueOnce(order).mockResolvedValue(null);
  });

  it('tìm theo cả mã đơn và số điện thoại đã chuẩn hóa, chỉ hiện QR của vé còn dùng', async () => {
    const { data } = await service.lookup(dto, '1.1.1.1');
    expect(findOne).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { bookingCode: 'BK-1', guestPhone: '0901234567' },
      }),
    );
    expect(data?.tickets.map((ticket) => ticket.qrCode)).toEqual([
      'TKT-1',
      null,
    ]);
    expect(redis.incrementWithTtl).not.toHaveBeenCalled();
  });

  it('chỉ gửi lại vé khi hai thông tin cùng khớp', async () => {
    await service.resendTickets(dto, '1.1.1.1');
    expect(resendVerified).toHaveBeenCalledWith(5);
    await expect(service.resendTickets(dto, '1.1.1.1')).rejects.toMatchObject({
      response: { error: { code: 'BOOKING_NOT_FOUND' } },
    });
    expect(resendVerified).toHaveBeenCalledTimes(1);
  });

  it('nhập sai thì đếm theo mã đơn và địa chỉ mạng', async () => {
    findOne.mockReset().mockResolvedValue(null);
    await expect(service.lookup(dto, '1.1.1.1')).rejects.toMatchObject({
      response: { error: { code: 'BOOKING_NOT_FOUND' } },
    });
    expect(
      redis.incrementWithTtl.mock.calls.map(([key]) => String(key)),
    ).toEqual(['guest-lookup:code:BK-1', 'guest-lookup:ip:1.1.1.1']);
  });

  it('khóa sau 5 lần sai, kể cả khi lần này nhập đúng', async () => {
    redis.get.mockResolvedValueOnce('5');
    await expect(service.lookup(dto, '1.1.1.1')).rejects.toMatchObject({
      response: { error: { code: 'LOOKUP_LOCKED' } },
    });
    expect(findOne).not.toHaveBeenCalled();
  });

  it('đơn của phiên khác trả lời giống đơn không tồn tại', async () => {
    await expect(
      service.getOwnOrder('BK-1', { role: 'GUEST', guestSessionId: 'g_b' }),
    ).rejects.toMatchObject({
      response: { error: { code: 'BOOKING_NOT_FOUND' } },
    });
  });
});
