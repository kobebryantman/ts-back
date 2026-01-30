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
  kind: 'audio' | 'video';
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
  kind: 'audio' | 'video';
}

interface ConsumerClosedDto {
  roomId: string;
  peerId: string;
  consumerId: string;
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
    this.logger.log(`Client connected: ${client.id}`);
  }

  handleDisconnect(client: Socket) {
    this.logger.log(`Client disconnected: ${client.id}`);
  }

  @SubscribeMessage('join-room')
  handleJoinRoom(
    @MessageBody() data: JoinRoomDto,
    @ConnectedSocket() client: Socket,
  ) {
    const { roomId, peerId } = data;

    client.join(roomId);
    this.logger.log(`Peer ${peerId} joined room ${roomId}`);

    void this.server.to(roomId).emit('user-joined', {
      roomId,
      peerId,
    });
  }

  @SubscribeMessage('leave-room')
  handleLeaveRoom(
    @MessageBody() data: LeaveRoomDto,
    @ConnectedSocket() client: Socket,
  ) {
    const { roomId, peerId } = data;

    client.leave(roomId);
    this.logger.log(`Peer ${peerId} left room ${roomId}`);

    void this.server.to(roomId).emit('user-left', {
      roomId,
      peerId,
    });
  }

  @SubscribeMessage('producer-created')
  handleProducerCreated(@MessageBody() data: ProducerCreatedDto) {
    const { roomId, peerId, producerId, kind } = data;
    this.logger.log(
      `Producer ${producerId} (${kind}) created by ${peerId} in room ${roomId}`,
    );

    void this.server.to(roomId).emit('new-producer', {
      roomId,
      peerId,
      producerId,
      kind,
    });
  }

  @SubscribeMessage('producer-closed')
  handleProducerClosed(@MessageBody() data: ProducerClosedDto) {
    const { roomId, peerId, producerId } = data;
    this.logger.log(
      `Producer ${producerId} closed by ${peerId} in room ${roomId}`,
    );

    void this.server.to(roomId).emit('producer-closed', {
      roomId,
      peerId,
      producerId,
    });
  }

  @SubscribeMessage('consumer-created')
  handleConsumerCreated(@MessageBody() data: ConsumerCreatedDto) {
    const { roomId, peerId, consumerId, producerId, kind } = data;
    this.logger.log(
      `Consumer ${consumerId} (${kind}) created by ${peerId} in room ${roomId}`,
    );

    void this.server.to(roomId).emit('new-consumer', {
      roomId,
      peerId,
      consumerId,
      producerId,
      kind,
    });
  }

  @SubscribeMessage('consumer-closed')
  handleConsumerClosed(@MessageBody() data: ConsumerClosedDto) {
    const { roomId, peerId, consumerId } = data;
    this.logger.log(
      `Consumer ${consumerId} closed by ${peerId} in room ${roomId}`,
    );

    void this.server.to(roomId).emit('consumer-closed', {
      roomId,
      peerId,
      consumerId,
    });
  }

  broadcastToRoom(roomId: string, event: string, data: any): Promise<void> {
    this.server.to(roomId).emit(event, data);
    return Promise.resolve();
  }

  broadcastToAll(event: string, data: any): Promise<void> {
    this.server.emit(event, data);
    return Promise.resolve();
  }
}
