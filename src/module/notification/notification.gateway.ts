import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import {
  ConnectedSocket,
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
import { Notification } from './entities/notification.entity';

/**
 * WebSocket Gateway truyền thông báo realtime theo từng tài khoản.
 * Bắt buộc xác thực JWT lúc kết nối và tự động gán room theo userId từ JWT (chống IDOR nghe lén).
 */
@WebSocketGateway({
  namespace: '/notification',
  cors: {
    origin: getAllowedCorsOrigins(),
    credentials: true,
  },
})
export class NotificationGateway
  implements OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect
{
  @WebSocketServer()
  server: Server;

  private readonly logger = new Logger(NotificationGateway.name);

  constructor(
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
    private readonly redisService: RedisService,
    private readonly dataSource: DataSource,
  ) {}

  afterInit(): void {
    this.logger.log(
      'NotificationGateway initialized – namespace: /notification',
    );
  }

  /**
   * Xác thực Access Token ngay khi client kết nối tới /notification và tự động join room của chính user đó.
   */
  async handleConnection(client: ISocketWithUser): Promise<void> {
    const token = extractSocketAccessToken(client);
    const accessSecret = this.configService.get<string>(
      ENV_VARS.JWT_ACCESS_SECRET,
    );

    if (!token || !accessSecret) {
      client.emit('error', { message: 'Yêu cầu xác thực để nhận thông báo' });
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
        message: 'Phiên đăng nhập không hợp lệ hoặc đã hết hạn',
      });
      client.disconnect(true);
      return;
    }

    // Gắn user đã xác thực vào socket.data và chỉ cho phép join duy nhất room của chính user này
    client.data.user = user;
    const room = this.getRoomName(user.id);
    await this.joinOwnerRoom(client, user.id);

    this.logger.debug(
      `Client ${client.id} (user #${user.id}) connected & joined ${room}`,
    );
  }

  handleDisconnect(client: ISocketWithUser): void {
    this.logger.debug(`Client disconnected from notification: ${client.id}`);
  }

  @SubscribeMessage('join-notification')
  async handleJoinNotification(
    @ConnectedSocket() client: ISocketWithUser,
  ): Promise<void> {
    // SECURITY: Luôn lấy userId từ JWT đã xác thực, tuyệt đối bỏ qua userId do client gửi trong payload
    const authenticatedUser = client.data.user;
    if (!authenticatedUser) {
      // Handshake có thể vẫn đang kiểm tra JWT; handleConnection sẽ tự join hoặc từ chối.
      return;
    }

    await this.joinOwnerRoom(client, authenticatedUser.id);
  }

  @SubscribeMessage('leave-notification')
  async handleLeaveNotification(
    @ConnectedSocket() client: ISocketWithUser,
  ): Promise<void> {
    const authenticatedUser = client.data.user;
    if (!authenticatedUser) {
      return;
    }

    const room = this.getRoomName(authenticatedUser.id);
    await client.leave(room);
  }

  /**
   * Phát thông báo mới qua WebSocket vào đúng room riêng của user đích.
   */
  emitNewNotification(userId: number, notification: Notification): void {
    const room = this.getRoomName(userId);
    this.server.to(room).emit('new-notification', notification);
    this.logger.debug(`[new-notification] emitted to room=${room}`);
  }

  private async joinOwnerRoom(
    client: ISocketWithUser,
    userId: number,
  ): Promise<void> {
    await client.join(this.getRoomName(userId));
    // Client chỉ tải lại sau khi đã vào room, tránh mất sự kiện trong lúc xác thực.
    client.emit('joined', {
      userId,
      message: 'Đã kết nối kênh nhận thông báo của bạn.',
    });
  }

  private getRoomName(userId: number): string {
    return `user-notification:${userId}`;
  }
}
