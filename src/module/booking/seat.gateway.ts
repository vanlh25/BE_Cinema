import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import {
  ConnectedSocket,
  MessageBody,
  OnGatewayConnection,
  OnGatewayDisconnect,
  OnGatewayInit,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { Server } from 'socket.io';
import { DataSource } from 'typeorm';
import { ENV_VARS } from '../../constants/env.constants';
import {
  extractSocketAccessToken,
  getAllowedCorsOrigins,
  ISocketWithUser,
  verifySocketAccessToken,
} from '../../core/security/jwt/ws-auth.helper';
import { RedisService } from '../redis/redis.service';

interface IShowtimeRoomPayload {
  showtimeId?: number;
}

const MAX_SHOWTIME_ROOMS_PER_CLIENT = 5;

/**
 * WebSocket Gateway đồng bộ trạng thái sơ đồ ghế realtime theo từng room suất chiếu.
 * Khách vãng lai được xem sơ đồ ghế (chỉ đọc), nếu có JWT thì xác thực nghiêm ngặt;
 * mọi thao tác giữ/nhả ghế đều đi qua REST API có JwtAuthGuard.
 */
@WebSocketGateway({
  namespace: '/seat',
  cors: {
    origin: getAllowedCorsOrigins(),
    credentials: true,
  },
})
export class SeatGateway
  implements OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect
{
  @WebSocketServer()
  server: Server;

  private readonly logger = new Logger(SeatGateway.name);

  constructor(
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
    private readonly redisService: RedisService,
    private readonly dataSource: DataSource,
  ) {}

  afterInit(): void {
    this.logger.log('SeatGateway initialized – namespace: /seat');
  }

  /**
   * Kiểm tra JWT khi kết nối có mang token; từ chối ngay nếu token giả mạo, hết hạn hoặc bị thu hồi.
   */
  async handleConnection(client: ISocketWithUser): Promise<void> {
    client.data.joinedShowtimes = new Set<number>();

    const token = extractSocketAccessToken(client);
    if (!token) {
      this.logger.debug(`Guest client connected to /seat: ${client.id}`);
      return;
    }

    const accessSecret = this.configService.get<string>(
      ENV_VARS.JWT_ACCESS_SECRET,
    );
    if (!accessSecret) {
      client.disconnect(true);
      return;
    }

    const user = await verifySocketAccessToken(
      token,
      accessSecret,
      this.jwtService,
      this.redisService,
      this.dataSource,
    );

    if (!user) {
      client.emit('error', {
        message: 'Token xác thực không hợp lệ hoặc đã hết hạn',
      });
      client.disconnect(true);
      return;
    }

    client.data.user = user;
    this.logger.debug(
      `Authenticated client connected to /seat: ${client.id} (user #${user.id})`,
    );
  }

  handleDisconnect(client: ISocketWithUser): void {
    client.data.joinedShowtimes?.clear();
    this.logger.debug(`Client disconnected from /seat: ${client.id}`);
  }

  /**
   * Đăng ký theo dõi trạng thái ghế realtime của một suất chiếu cụ thể.
   */
  @SubscribeMessage('join-showtime')
  async handleJoinShowtime(
    @MessageBody() data: IShowtimeRoomPayload | undefined,
    @ConnectedSocket() client: ISocketWithUser,
  ): Promise<void> {
    const showtimeId = Number(data?.showtimeId);
    if (!Number.isInteger(showtimeId) || showtimeId <= 0) {
      client.emit('error', { message: 'showtimeId không hợp lệ' });
      return;
    }

    const joined = client.data.joinedShowtimes ?? new Set<number>();
    client.data.joinedShowtimes = joined;

    // Giới hạn số lượng room mỗi kết nối có thể tham gia đồng thời để chống lạm dụng tài nguyên
    if (
      !joined.has(showtimeId) &&
      joined.size >= MAX_SHOWTIME_ROOMS_PER_CLIENT
    ) {
      const oldestShowtimeId = joined.values().next().value;
      if (oldestShowtimeId !== undefined) {
        await client.leave(this.getRoomName(oldestShowtimeId));
        joined.delete(oldestShowtimeId);
      }
    }

    const room = this.getRoomName(showtimeId);
    await client.join(room);
    joined.add(showtimeId);

    this.logger.debug(`Client ${client.id} joined room: ${room}`);
    client.emit('joined', {
      showtimeId,
      message: `Đã kết nối sơ đồ ghế suất chiếu #${showtimeId}.`,
    });
  }

  /**
   * Rời khỏi room của suất chiếu khi người dùng đóng màn hình chọn ghế.
   */
  @SubscribeMessage('leave-showtime')
  async handleLeaveShowtime(
    @MessageBody() data: IShowtimeRoomPayload | undefined,
    @ConnectedSocket() client: ISocketWithUser,
  ): Promise<void> {
    const showtimeId = Number(data?.showtimeId);
    if (!Number.isInteger(showtimeId) || showtimeId <= 0) {
      return;
    }

    const room = this.getRoomName(showtimeId);
    await client.leave(room);
    client.data.joinedShowtimes?.delete(showtimeId);
    this.logger.debug(`Client ${client.id} left room: ${room}`);
  }

  /**
   * Phát cập nhật trạng thái ghế tới đúng room của suất chiếu (không broadcast toàn hệ thống).
   */
  emitSeatUpdate(
    showtimeId: number,
    heldSeatIds: number[],
    bookedSeatIds: number[],
  ): void {
    const room = this.getRoomName(showtimeId);
    const allUnavailableSeatIds = [
      ...new Set([...heldSeatIds, ...bookedSeatIds]),
    ];

    this.server.to(room).emit('seat-update', {
      showtimeId,
      heldSeatIds,
      bookedSeatIds,
      allUnavailableSeatIds,
    });

    this.logger.debug(
      `[seat-update] room=${room} held=${heldSeatIds.length} booked=${bookedSeatIds.length}`,
    );
  }

  private getRoomName(showtimeId: number): string {
    return `showtime:${showtimeId}`;
  }
}
