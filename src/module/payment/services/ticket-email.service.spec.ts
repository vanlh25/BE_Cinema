import { Repository } from 'typeorm';
import { Booking } from '../../booking/entities/booking.entity';
import { MailService } from '../../mails/mail.service';
import { RedisService } from '../../redis/redis.service';
import { TicketEmailService } from './ticket-email.service';

describe('TicketEmailService', () => {
  const findOne = jest.fn();
  const send = jest.fn();
  const redis = {
    acquireLock: jest.fn(),
    releaseLock: jest.fn(),
    incrementWithTtl: jest.fn(),
  };
  const service = new TicketEmailService(
    { findOne } as unknown as Repository<Booking>,
    { sendBookingConfirmationEmail: send } as unknown as MailService,
    redis as unknown as RedisService,
  );
  const guest = { role: 'GUEST' as const, guestSessionId: 'g_a' };
  const ticket = (id: number, change: object = {}) => ({
    id,
    qrCode: `TKT-${id}`,
    status: 'ACTIVE',
    isCheckedIn: false,
    audienceType: 'ADULT',
    seat: { label: `A${id}` },
    ...change,
  });
  const order = {
    id: 1,
    status: 'PAID',
    guestSessionId: 'g_a',
    guestEmail: 'khachle@example.com',
    showtime: {
      movieEndTime: new Date(Date.now() + 60_000),
      movie: { title: 'Phim' },
      room: { name: 'P1', cinemaId: 5, cinema: { name: 'Rạp' } },
    },
    tickets: [ticket(1), ticket(2, { status: 'USED', isCheckedIn: true })],
  };
  const expectCode = (change: object, code: string) => {
    findOne.mockResolvedValue({ ...order, ...change });
    return expect(service.resendForActor(1, guest)).rejects.toMatchObject({
      response: { error: { code } },
    });
  };

  beforeEach(() => {
    jest.resetAllMocks();
    findOne.mockResolvedValue(order);
    redis.acquireLock.mockResolvedValue(true);
    redis.incrementWithTtl.mockResolvedValue(1);
  });

  it('chỉ gửi vé chưa soát và che bớt email trong câu trả lời', async () => {
    const { data } = await service.resendForActor(1, guest);
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({ seatLabels: ['A1'] }),
    );
    expect(data).toEqual({ email: 'kh***@example.com' });
  });

  it('đơn của người khác trả lời như không tồn tại', async () => {
    await expectCode({ guestSessionId: 'g_b' }, 'BOOKING_NOT_FOUND');
  });

  it('không gửi khi đơn không còn vé dùng được', async () => {
    await expectCode({ status: 'CANCELLED' }, 'NO_TICKET_TO_SEND');
    await expectCode({ tickets: [order.tickets[1]] }, 'NO_TICKET_TO_SEND');
    await expectCode({ guestEmail: null }, 'NO_EMAIL');
    expect(send).not.toHaveBeenCalled();
  });

  it('giới hạn một phút một lần và năm lần một ngày', async () => {
    redis.incrementWithTtl.mockResolvedValue(6);
    await expectCode({}, 'RESEND_LIMIT_REACHED');
    redis.acquireLock.mockResolvedValue(false);
    await expectCode({}, 'RESEND_TOO_SOON');
    expect(send).not.toHaveBeenCalled();
  });

  it('máy chủ email lỗi thì báo rõ và cho thử lại ngay', async () => {
    send.mockRejectedValue(new Error('SMTP'));
    await expectCode({}, 'MAIL_FAILED');
    expect(redis.releaseLock).toHaveBeenCalled();
  });
});
