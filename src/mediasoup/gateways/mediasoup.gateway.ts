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
    origin: '*',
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

  constructor(private readonly mediasoupService: MediasoupService) {}

  handleConnection(client: Socket) {
    this.logger.log('========================================');
    this.logger.log('🔗 New WebSocket connection established');
    this.logger.log(`   - Client ID: ${client.id}`);
    this.logger.log(`   - IP Address: ${client.handshake.address}`);
    this.logger.log(`   - User Agent: ${client.handshake.headers['user-agent'] || 'Unknown'}`);
    this.logger.log('========================================');
  }

  handleDisconnect(client: Socket) {
    this.logger.log('========================================');
    this.logger.log('🔌 WebSocket connection closed');
    this.logger.log(`   - Client ID: ${client.id}`);
    this.logger.log('========================================');
  }

  @SubscribeMessage('join-room')
  handleJoinRoom(
    @MessageBody() data: JoinRoomDto,
    @ConnectedSocket() client: Socket,
  ) {
    const { roomId, peerId } = data;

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
    const roomInfo = this.mediasoupService.getRoomInfo(roomId);
    client.emit('room-info', roomInfo);
  }

  @SubscribeMessage('leave-room')
  handleLeaveRoom(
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
    this.mediasoupService.leaveRoom(roomId, peerId);

    // 发送日志到前端
    this.sendServerLog(roomId, `用户 ${peerId} 离开了房间`, 'info');

    this.server.to(roomId).emit('user-left', {
      roomId,
      peerId,
    });

    this.logger.log(`✅ Peer ${peerId} successfully left room ${roomId}`);
    this.logger.log('========================================');
  }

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

    this.logger.log(`✅ Producer ${producerId} (${kind}) created by ${peerId} in room ${roomId}`);
    this.logger.log('========================================');
  }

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

    this.logger.log(`✅ Producer ${producerId} closed by ${peerId} in room ${roomId}`);
    this.logger.log('========================================');
  }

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

    this.logger.log(`✅ Consumer ${consumerId} (${kind}) created by ${peerId} in room ${roomId}`);
    this.logger.log('========================================');
  }

  @SubscribeMessage('consumer-closed')
  handleConsumerClosed(@MessageBody() data: ConsumerClosedDto) {
    const { roomId, peerId, consumerId } = data;
    this.logger.log('========================================');
    this.logger.log('🔴 Processing consumer-closed event');
    this.logger.log(`   - Room ID: ${roomId}`);
    this.logger.log(`   - Peer ID: ${peerId}`);
    this.logger.log(`   - Consumer ID: ${consumerId}`);

    this.mediasoupService.removeConsumerFromRoom(roomId, consumerId);

    this.server.to(roomId).emit('consumer-closed', {
      roomId,
      peerId,
      consumerId,
    });

    this.logger.log(`✅ Consumer ${consumerId} closed by ${peerId} in room ${roomId}`);
    this.logger.log('========================================');
  }

  // ==================== 屏幕共享事件处理 ====================

  @SubscribeMessage('screen-share-started')
  handleScreenShareStarted(@MessageBody() data: ScreenShareStartedDto) {
    const { roomId, peerId, producerId } = data;
    this.logger.log('========================================');
    this.logger.log('🖥️  Processing screen-share-started event');
    this.logger.log(`   - Room ID: ${roomId}`);
    this.logger.log(`   - Peer ID: ${peerId}`);
    this.logger.log(`   - Producer ID: ${producerId}`);
    
    console.log('🔍 [DEBUG] screen-share-started event received:', data);
    console.log('🔍 [DEBUG] Calling addProducerToRoom with:', { roomId, producerId, kind: 'screen', peerId });

    this.mediasoupService.addProducerToRoom(roomId, producerId, 'screen', peerId);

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

  sendServerLog(roomId: string, message: string, type: 'info' | 'success' | 'error' | 'warn' = 'info'): void {
    const logData = {
      message,
      type,
      time: new Date().toLocaleTimeString(),
    };
    this.server.to(roomId).emit('server-log', logData);
  }

  sendServerLogToAll(message: string, type: 'info' | 'success' | 'error' | 'warn' = 'info'): void {
    const logData = {
      message,
      type,
      time: new Date().toLocaleTimeString(),
    };
    this.server.emit('server-log', logData);
  }
}
