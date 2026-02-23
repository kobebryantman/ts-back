import {
  WebSocketGateway,
  WebSocketServer,
  SubscribeMessage,
  OnGatewayConnection,
  OnGatewayDisconnect,
  MessageBody,
  ConnectedSocket,
} from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';
import { Logger } from '@nestjs/common';
import { MediasoupService } from '../services/mediasoup.service';

interface JoinRoomDto {
  roomId: string;
  peerId: string;
}

interface LeaveRoomDto {
  roomId: string;
  peerId: string;
}

interface ProducerCreatedDto {
  roomId: string;
  peerId: string;
  producerId: string;
  kind: 'audio' | 'video' | 'screen';
}

interface ProducerClosedDto {
  roomId: string;
  peerId: string;
  producerId: string;
}

interface ConsumerCreatedDto {
  roomId: string;
  peerId: string;
  consumerId: string;
  producerId: string;
  kind: 'audio' | 'video' | 'screen';
}

interface ConsumerClosedDto {
  roomId: string;
  peerId: string;
  consumerId: string;
}

// 屏幕共享相关 DTO
interface ScreenShareStartedDto {
  roomId: string;
  peerId: string;
  producerId: string;
}

interface ScreenShareStoppedDto {
  roomId: string;
  peerId: string;
}

@WebSocketGateway({
  cors: {
    origin: process.env.FRONTEND_URL || 'http://localhost:5173',
    methods: ['GET', 'POST'],
    credentials: true,
  },
})
export class MediasoupGateway
  implements OnGatewayConnection, OnGatewayDisconnect
{
  @WebSocketServer()
  server: Server;

  private readonly logger = new Logger(MediasoupGateway.name);
  // 记录 client 和 peerId 的映射关系
  private clientToPeer = new Map<string, string>(); // clientId -> peerId
  private peerToClient = new Map<string, string>(); // peerId -> clientId

  constructor(private readonly mediasoupService: MediasoupService) {}

  // WebSocket连接建立回调
  handleConnection(client: Socket) {
    this.logger.log('========================================');
    this.logger.log('🔗 New WebSocket connection established');
    this.logger.log(`   - Client ID: ${client.id}`);
    this.logger.log(`   - IP Address: ${client.handshake.address}`);
    this.logger.log(
      `   - User Agent: ${client.handshake.headers['user-agent'] || 'Unknown'}`,
    );
    this.logger.log('========================================');
  }

  // WebSocket连接断开回调
  async handleDisconnect(client: Socket) {
    this.logger.log('========================================');
    this.logger.log('🔌 WebSocket connection closed');
    this.logger.log(`   - Client ID: ${client.id}`);

    // 查找对应的 peerId
    const peerId = this.clientToPeer.get(client.id);
    if (peerId) {
      this.logger.log(`   - Peer ID: ${peerId}`);

      // 获取房间 ID
      const roomId = this.mediasoupService.getRoomIdByPeerId(peerId);
      if (roomId) {
        this.logger.log(`   - Room ID: ${roomId}`);

        // 清理所有资源
        await this.mediasoupService.cleanupPeerResources(peerId);

        // 从房间移除
        this.mediasoupService.leaveRoom(roomId, peerId);

        // 通知房间内其他用户
        this.server.to(roomId).emit('user-left', {
          roomId,
          peerId,
        });

        // 发送日志
        this.sendServerLog(roomId, `用户 ${peerId} 断开连接`, 'warn');
      }

      // 清理映射关系
      this.clientToPeer.delete(client.id);
      this.peerToClient.delete(peerId);
    }

    this.logger.log('========================================');
  }

  // 加入房间（用户加入面试房间）
  @SubscribeMessage('join-room')
  async handleJoinRoom(
    @MessageBody() data: JoinRoomDto,
    @ConnectedSocket() client: Socket,
  ) {
    const { roomId, peerId } = data;

    // 记录 client 和 peerId 的映射
    this.clientToPeer.set(client.id, peerId);
    this.peerToClient.set(peerId, client.id);

    client.join(roomId);
    this.mediasoupService.joinRoom(roomId, peerId);
    this.logger.log(`Peer ${peerId} joined room ${roomId}`);

    // 发送日志到前端
    this.sendServerLog(roomId, `用户 ${peerId} 加入了房间`, 'info');

    // 通知房间内其他用户
    client.to(roomId).emit('user-joined', {
      roomId,
      peerId,
    });

    // 向加入者发送房间内现有参与者列表
    const roomInfo = await this.mediasoupService.getRoomInfo(roomId);
    client.emit('room-info', roomInfo);
  }

  // 离开房间（用户离开面试房间）
  @SubscribeMessage('leave-room')
  async handleLeaveRoom(
    @MessageBody() data: LeaveRoomDto,
    @ConnectedSocket() client: Socket,
  ) {
    const { roomId, peerId } = data;

    this.logger.log('========================================');
    this.logger.log('🚪 Processing leave-room request');
    this.logger.log(`   - Client ID: ${client.id}`);
    this.logger.log(`   - Room ID: ${roomId}`);
    this.logger.log(`   - Peer ID: ${peerId}`);

    client.leave(roomId);

    // 清理所有资源
    await this.mediasoupService.cleanupPeerResources(peerId);

    // 从房间移除
    this.mediasoupService.leaveRoom(roomId, peerId);

    // 清理映射关系
    this.clientToPeer.delete(client.id);
    this.peerToClient.delete(peerId);

    // 发送日志到前端
    this.sendServerLog(roomId, `用户 ${peerId} 离开了房间`, 'info');

    this.server.to(roomId).emit('user-left', {
      roomId,
      peerId,
    });

    this.logger.log(`✅ Peer ${peerId} successfully left room ${roomId}`);
    this.logger.log('========================================');
  }

  // 生产者创建事件处理（媒体流开始发送）
  @SubscribeMessage('producer-created')
  handleProducerCreated(@MessageBody() data: ProducerCreatedDto) {
    const { roomId, peerId, producerId, kind } = data;
    this.logger.log('========================================');
    this.logger.log('🎬 Processing producer-created event');
    this.logger.log(`   - Room ID: ${roomId}`);
    this.logger.log(`   - Peer ID: ${peerId}`);
    this.logger.log(`   - Producer ID: ${producerId}`);
    this.logger.log(`   - Kind: ${kind}`);

    this.mediasoupService.addProducerToRoom(roomId, producerId, kind, peerId);

    // 发送日志到前端
    this.sendServerLog(roomId, `用户 ${peerId} 开始发送 ${kind} 流`, 'info');

    this.server.to(roomId).emit('new-producer', {
      roomId,
      peerId,
      producerId,
      kind,
    });

    this.logger.log(
      `✅ Producer ${producerId} (${kind}) created by ${peerId} in room ${roomId}`,
    );
    this.logger.log('========================================');
  }

  // 生产者关闭事件处理（媒体流停止发送）
  @SubscribeMessage('producer-closed')
  handleProducerClosed(@MessageBody() data: ProducerClosedDto) {
    const { roomId, peerId, producerId } = data;
    this.logger.log('========================================');
    this.logger.log('🔴 Processing producer-closed event');
    this.logger.log(`   - Room ID: ${roomId}`);
    this.logger.log(`   - Peer ID: ${peerId}`);
    this.logger.log(`   - Producer ID: ${producerId}`);

    this.mediasoupService.removeProducerFromRoom(roomId, producerId);

    // 发送日志到前端
    this.sendServerLog(roomId, `用户 ${peerId} 停止发送流`, 'info');

    this.server.to(roomId).emit('producer-closed', {
      roomId,
      peerId,
      producerId,
    });

    this.logger.log(
      `✅ Producer ${producerId} closed by ${peerId} in room ${roomId}`,
    );
    this.logger.log('========================================');
  }

  // 消费者创建事件处理（媒体流开始接收）
  @SubscribeMessage('consumer-created')
  handleConsumerCreated(@MessageBody() data: ConsumerCreatedDto) {
    const { roomId, peerId, consumerId, producerId, kind } = data;
    this.logger.log('========================================');
    this.logger.log('🎥 Processing consumer-created event');
    this.logger.log(`   - Room ID: ${roomId}`);
    this.logger.log(`   - Peer ID: ${peerId}`);
    this.logger.log(`   - Consumer ID: ${consumerId}`);
    this.logger.log(`   - Producer ID: ${producerId}`);
    this.logger.log(`   - Kind: ${kind}`);

    this.mediasoupService.addConsumerToRoom(roomId, consumerId);

    this.server.to(roomId).emit('new-consumer', {
      roomId,
      peerId,
      consumerId,
      producerId,
      kind,
    });

    this.logger.log(
      `✅ Consumer ${consumerId} (${kind}) created by ${peerId} in room ${roomId}`,
    );
    this.logger.log('========================================');
  }

  // 消费者关闭事件处理（媒体流停止接收）
  @SubscribeMessage('consumer-closed')
  handleConsumerClosed(@MessageBody() data: ConsumerClosedDto) {
    const { roomId, peerId, consumerId } = data;
    this.logger.log('========================================');
    this.logger.log('🔴 Processing consumer-closed event');
    this.logger.log(`   - Room ID: ${roomId}`);
    this.logger.log(`   - Peer ID: ${peerId}`);
    this.logger.log(`   - Consumer ID: ${consumerId}`);

    // 获取 consumer 对应的 producerId
    const producerId = this.mediasoupService.getConsumerProducerId(consumerId);

    this.mediasoupService.removeConsumerFromRoom(roomId, consumerId);

    this.server.to(roomId).emit('consumer-closed', {
      roomId,
      peerId,
      consumerId,
      producerId,
    });

    this.logger.log(
      `✅ Consumer ${consumerId} (producer: ${producerId}) closed by ${peerId} in room ${roomId}`,
    );
    this.logger.log('========================================');
  }

  // ==================== 屏幕共享事件处理 ====================

  // 屏幕共享开始事件处理
  @SubscribeMessage('screen-share-started')
  handleScreenShareStarted(@MessageBody() data: ScreenShareStartedDto) {
    const { roomId, peerId, producerId } = data;
    this.logger.log('========================================');
    this.logger.log('🖥️  Processing screen-share-started event');
    this.logger.log(`   - Room ID: ${roomId}`);
    this.logger.log(`   - Peer ID: ${peerId}`);
    this.logger.log(`   - Producer ID: ${producerId}`);

    this.mediasoupService.addProducerToRoom(
      roomId,
      producerId,
      'screen',
      peerId,
    );

    // 发送日志到前端
    this.sendServerLog(roomId, `用户 ${peerId} 开始屏幕共享`, 'info');

    this.server.to(roomId).emit('screen-share-started', {
      roomId,
      peerId,
      producerId,
    });

    this.logger.log(`✅ Screen share started by ${peerId} in room ${roomId}`);
    this.logger.log('========================================');
  }

  // 屏幕共享停止事件处理
  @SubscribeMessage('screen-share-stopped')
  handleScreenShareStopped(@MessageBody() data: ScreenShareStoppedDto) {
    const { roomId, peerId } = data;
    this.logger.log('========================================');
    this.logger.log('🖥️  Processing screen-share-stopped event');
    this.logger.log(`   - Room ID: ${roomId}`);
    this.logger.log(`   - Peer ID: ${peerId}`);

    // 发送日志到前端
    this.sendServerLog(roomId, `用户 ${peerId} 停止屏幕共享`, 'info');

    this.server.to(roomId).emit('screen-share-stopped', {
      roomId,
      peerId,
    });

    this.logger.log(`✅ Screen share stopped by ${peerId} in room ${roomId}`);
    this.logger.log('========================================');
  }

  // ==================== 广播方法 ====================

  broadcastToRoom(roomId: string, event: string, data: any): Promise<void> {
    this.server.to(roomId).emit(event, data);
    return Promise.resolve();
  }

  broadcastToAll(event: string, data: any): Promise<void> {
    this.server.emit(event, data);
    return Promise.resolve();
  }

  // ==================== 日志方法 ====================

  sendServerLog(
    roomId: string,
    message: string,
    type: 'info' | 'success' | 'error' | 'warn' = 'info',
  ): void {
    const logData = {
      message,
      type,
      time: new Date().toLocaleTimeString(),
    };
    this.server.to(roomId).emit('server-log', logData);
  }

  sendServerLogToAll(
    message: string,
    type: 'info' | 'success' | 'error' | 'warn' = 'info',
  ): void {
    const logData = {
      message,
      type,
      time: new Date().toLocaleTimeString(),
    };
    this.server.emit('server-log', logData);
  }
}
