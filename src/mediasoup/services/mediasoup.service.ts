import {
  Injectable,
  Logger,
  OnModuleInit,
  OnModuleDestroy,
} from '@nestjs/common';
import * as mediasoup from 'mediasoup';
import type {
  Worker,
  Router,
  Transport,
  Producer,
  Consumer,
  RtpCapabilities,
  RtpParameters,
  DtlsParameters,
} from 'mediasoup/types';
import { IMediasoupService } from '../interfaces/mediasoup-service.interface';
import type { RoomInfo, RoomInfoDto, ProducerInfo } from '../dto/mediasoup.dto';

@Injectable()
export class MediasoupService
  implements IMediasoupService, OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(MediasoupService.name);
  private worker: Worker;
  private router: Router;
  private transports = new Map<string, Transport>();
  private producers = new Map<string, Producer>();
  private consumers = new Map<string, Consumer>();
  private rooms = new Map<string, RoomInfo>();
  private peerRooms = new Map<string, string>();
  private transportPeers = new Map<string, string>();
  // 记录每个 peer 的所有资源
  private peerTransports = new Map<string, Set<string>>(); // peerId -> Set<transportId>
  private peerProducers = new Map<string, Set<string>>(); // peerId -> Set<producerId>
  private peerConsumers = new Map<string, Set<string>>(); // peerId -> Set<consumerId>

  // 初始化 Mediasoup Worker（创建媒体处理工作进程）
  async onModuleInit() {
    await this.initializeWorker();
    await this.createRouter();
    this.logger.log('Mediasoup service initialized');
  }

  // 清理资源（关闭 Worker）
  onModuleDestroy() {
    this.cleanup();
  }

  // 初始化 Worker（创建媒体处理工作进程）
  private async initializeWorker() {
    this.worker = await mediasoup.createWorker({
      logLevel: 'warn',
      rtcMinPort: 10000,
      rtcMaxPort: 20000,
    });

    this.worker.on('died', () => {
      this.logger.error('Mediasoup worker died');
      process.exit(1);
    });
  }

  // 创建路由器（用于管理媒体流的转发）
  private async createRouter() {
    const mediaCodecs = [
      {
        kind: 'audio' as const,
        mimeType: 'audio/opus',
        clockRate: 48000,
        channels: 2,
      },
      {
        kind: 'audio' as const,
        mimeType: 'audio/PCMU',
        clockRate: 8000,
        channels: 1,
      },
      {
        kind: 'audio' as const,
        mimeType: 'audio/PCMA',
        clockRate: 8000,
        channels: 1,
      },
      { kind: 'video' as const, mimeType: 'video/VP8', clockRate: 90000 },
      { kind: 'video' as const, mimeType: 'video/VP9', clockRate: 90000 },
      { kind: 'video' as const, mimeType: 'video/H264', clockRate: 90000 },
    ];

    this.router = await this.worker.createRouter({ mediaCodecs });
  }

  // 获取 Worker
  async getWorker(): Promise<Worker> {
    return this.worker;
  }

  // 获取 Router
  async getRouter(): Promise<Router> {
    return this.router;
  }

  // 获取路由器RTP能力（获取支持的媒体编解码器）
  getRouterRtpCapabilities(): Promise<RtpCapabilities> {
    return Promise.resolve(this.router.rtpCapabilities);
  }

  // 创建传输通道（用于发送或接收媒体流）
  async createTransport(
    transportType: 'webRtc' | 'plain',
    direction: 'send' | 'recv',
    roomId: string,
    peerId: string,
  ) {
    const webRtcTransportOptions = {
      listenIps: [{ ip: '0.0.0.0', announcedIp: '127.0.0.1' }],
      enableUdp: true,
      enableTcp: true,
      preferUdp: true,
    };
    const plainTransportOptions = {
      listenIp: '0.0.0.0',
      announcedIp: '127.0.0.1',
      enableUdp: true,
      enableTcp: true,
    };
    const transport =
      transportType === 'webRtc'
        ? await this.router.createWebRtcTransport(webRtcTransportOptions)
        : await this.router.createPlainTransport(plainTransportOptions);
    this.transports.set(transport.id, transport);
    this.addTransportToRoom(roomId, transport.id);
    this.transportPeers.set(transport.id, peerId);

    // 记录 peer 的 transport
    if (!this.peerTransports.has(peerId)) {
      this.peerTransports.set(peerId, new Set());
    }
    this.peerTransports.get(peerId)!.add(transport.id);

    if ('on' in transport) {
      (transport as any).on('transportclose', () => {
        this.transports.delete(transport.id);
        const peerId = this.transportPeers.get(transport.id);
        if (peerId) {
          this.peerTransports.get(peerId)?.delete(transport.id);
          this.transportPeers.delete(transport.id);
        }
      });
    }
    return transport;
  }

  // 连接传输通道（建立DTLS连接）
  async connectTransport(transportId: string, dtlsParameters: DtlsParameters) {
    const transport = this.transports.get(transportId);
    if (!transport) throw new Error('Transport not found');
    await transport.connect({ dtlsParameters });
  }

  // 创建生产者（发送媒体流到服务器）
  async createProducer(
    transportId: string,
    rtpParameters: RtpParameters,
    kind: 'audio' | 'video' | 'screen',
    roomId: string,
    peerId: string,
  ) {
    const transport = this.transports.get(transportId);
    if (!transport) throw new Error('Transport not found');
    const actualKind = kind === 'screen' ? 'video' : kind;
    const producer = await transport.produce({
      kind: actualKind,
      rtpParameters,
    });
    this.producers.set(producer.id, producer);
    this.addProducerToRoomInternal(roomId, producer.id, kind, peerId);

    // 记录 peer 的 producer
    if (!this.peerProducers.has(peerId)) {
      this.peerProducers.set(peerId, new Set());
    }
    this.peerProducers.get(peerId)!.add(producer.id);

    producer.on('transportclose', () => {
      this.closeProducer(producer.id);
    });
    producer.on('@close', () => {
      this.closeProducer(producer.id);
    });
    return producer;
  }

  // 创建消费者（从服务器接收媒体流）
  async createConsumer(
    transportId: string,
    producerId: string,
    rtpCapabilities: RtpCapabilities,
    roomId: string,
    peerId: string,
    kind: 'audio' | 'video' | 'screen' = 'video',
  ) {
    const transport = this.transports.get(transportId);
    if (!transport) {
      throw new Error(`Transport ${transportId} not found`);
    }

    const producer = this.producers.get(producerId);
    if (!producer) {
      throw new Error(`Producer ${producerId} not found`);
    }

    if (!this.router.canConsume({ producerId, rtpCapabilities })) {
      throw new Error(
        `Cannot consume producer ${producerId} with given RTP capabilities`,
      );
    }

    let consumer;
    try {
      const paused = kind === 'video';
      consumer = await transport.consume({
        producerId,
        rtpCapabilities,
        paused,
      });
    } catch (error) {
      this.logger.error(
        `Failed to create consumer for producer ${producerId}:`,
        error,
      );
      throw new Error(
        `Failed to create consumer: ${error instanceof Error ? error.message : 'Unknown error'}`,
      );
    }

    // 只有在成功创建后才添加到 Map
    this.consumers.set(consumer.id, consumer);
    this.addConsumerToRoomInternal(roomId, consumer.id);

    // 记录 peer 的 consumer
    if (!this.peerConsumers.has(peerId)) {
      this.peerConsumers.set(peerId, new Set());
    }
    this.peerConsumers.get(peerId)!.add(consumer.id);

    consumer.on('transportclose', () => {
      this.closeConsumer(consumer.id);
    });
    consumer.on('producerclose', () => {
      this.closeConsumer(consumer.id);
    });

    try {
      await consumer.resume();
    } catch (error) {
      this.logger.error(`Failed to resume consumer ${consumer.id}:`, error);
      // 如果 resume 失败，清理 consumer
      this.closeConsumer(consumer.id);
      throw new Error(
        `Failed to resume consumer: ${error instanceof Error ? error.message : 'Unknown error'}`,
      );
    }

    return consumer;
  }

  // 暂停消费者（停止接收媒体流）
  async pauseConsumer(consumerId: string) {
    const consumer = this.consumers.get(consumerId);
    if (!consumer) throw new Error('Consumer not found');
    await consumer.pause();
  }

  // 恢复消费者（继续接收媒体流）
  async resumeConsumer(consumerId: string) {
    const consumer = this.consumers.get(consumerId);
    if (!consumer) throw new Error('Consumer not found');
    await consumer.resume();
  }

  // 关闭消费者（停止并清理媒体流）
  closeConsumer(consumerId: string): Promise<void> {
    return new Promise((resolve) => {
      const consumer = this.consumers.get(consumerId);
      if (consumer) {
        try {
          consumer.close();
        } catch (error) {
          this.logger.error(`Error closing consumer ${consumerId}:`, error);
        }
        this.consumers.delete(consumerId);

        // 从 peer 记录中移除
        for (const [peerId, consumerIds] of this.peerConsumers.entries()) {
          if (consumerIds.has(consumerId)) {
            consumerIds.delete(consumerId);
            if (consumerIds.size === 0) {
              this.peerConsumers.delete(peerId);
            }
            break;
          }
        }
      }
      resolve();
    });
  }

  // 暂停生产者（停止发送媒体流）
  async pauseProducer(producerId: string) {
    const producer = this.producers.get(producerId);
    if (!producer) throw new Error('Producer not found');
    await producer.pause();
  }

  // 恢复生产者（继续发送媒体流）
  async resumeProducer(producerId: string) {
    const producer = this.producers.get(producerId);
    if (!producer) throw new Error('Producer not found');
    await producer.resume();
  }

  // 关闭生产者（停止并清理媒体流）
  closeProducer(producerId: string): Promise<void> {
    return new Promise((resolve) => {
      const producer = this.producers.get(producerId);
      if (producer) {
        try {
          producer.close();
        } catch (error) {
          this.logger.error(`Error closing producer ${producerId}:`, error);
        }
        this.producers.delete(producerId);

        // 从 peer 记录中移除
        for (const [peerId, producerIds] of this.peerProducers.entries()) {
          if (producerIds.has(producerId)) {
            producerIds.delete(producerId);
            if (producerIds.size === 0) {
              this.peerProducers.delete(peerId);
            }
            break;
          }
        }
      }
      resolve();
    });
  }

  // 清理资源（关闭 Worker）
  cleanup() {
    this.worker?.close();
  }

  // 传输通道关闭回调
  onTransportClosed(transport: Transport): void {
    this.transports.delete(transport.id);
  }

  // 生产者关闭回调
  onProducerClosed(producer: Producer): void {
    this.producers.delete(producer.id);
  }

  // 消费者关闭回调
  onConsumerClosed(consumer: Consumer): void {
    this.consumers.delete(consumer.id);
  }

  // Worker关闭回调
  onWorkerClosed(worker: Worker): void {
    this.logger.log('Worker closed');
  }

  // Router关闭回调
  onRouterClosed(router: Router): void {
    this.logger.log('Router closed');
  }

  // 获取消费者的生产者ID
  getConsumerProducerId(consumerId: string): string | undefined {
    const consumer = this.consumers.get(consumerId);
    return consumer?.producerId;
  }

  // 添加传输通道到房间
  private addTransportToRoom(roomId: string, transportId: string) {
    const room = this.getOrCreateRoom(roomId);
    room.transports.add(transportId);
  }

  // 添加生产者到房间（内部方法）
  private addProducerToRoomInternal(
    roomId: string,
    producerId: string,
    kind: 'audio' | 'video' | 'screen',
    peerId: string = '',
  ) {
    const room = this.getOrCreateRoom(roomId);
    room.producers.set(producerId, { producerId, kind, peerId });
  }

  // 添加消费者到房间（内部方法）
  private addConsumerToRoomInternal(roomId: string, consumerId: string) {
    const room = this.getOrCreateRoom(roomId);
    room.consumers.add(consumerId);
  }

  // 获取或创建房间
  private getOrCreateRoom(roomId: string): RoomInfo {
    let room = this.rooms.get(roomId);
    if (!room) {
      room = {
        roomId,
        peers: new Set<string>(),
        transports: new Set<string>(),
        producers: new Map<string, ProducerInfo>(),
        consumers: new Set<string>(),
      };
      this.rooms.set(roomId, room);
    }
    return room;
  }

  // 添加生产者到房间（公开方法）
  addProducerToRoom(
    roomId: string,
    producerId: string,
    kind: 'audio' | 'video' | 'screen',
    peerId: string,
  ) {
    const room = this.getOrCreateRoom(roomId);
    room.producers.set(producerId, { producerId, kind, peerId });

    if (!this.producers.has(producerId)) {
      this.producers.set(producerId, {
        id: producerId,
        kind: kind as 'audio' | 'video',
        closed: false,
        close: () => {
          this.producers.delete(producerId);
        },
      } as any);
    }
  }

  // 从房间移除生产者
  removeProducerFromRoom(roomId: string, producerId: string) {
    const room = this.rooms.get(roomId);
    if (room) {
      room.producers.delete(producerId);
    }
  }

  // 添加消费者到房间（公开方法）
  addConsumerToRoom(roomId: string, consumerId: string) {
    const room = this.getOrCreateRoom(roomId);
    room.consumers.add(consumerId);
  }

  // 从房间移除消费者
  removeConsumerFromRoom(roomId: string, consumerId: string) {
    const room = this.rooms.get(roomId);
    if (room) {
      room.consumers.delete(consumerId);
    }
  }

  // 获取房间信息（查看房间内的参与者、传输通道、生产者和消费者）
  getRoomInfo(roomId: string): Promise<RoomInfoDto> {
    const room = this.rooms.get(roomId);
    if (!room) {
      return Promise.resolve({
        roomId,
        peers: [],
        transports: [],
        producers: [],
        consumers: [],
      });
    }

    return Promise.resolve({
      roomId,
      peers: Array.from(room.peers),
      transports: Array.from(room.transports),
      producers: Array.from(room.producers.values()),
      consumers: Array.from(room.consumers),
    });
  }

  // 加入房间（用户加入面试房间）
  joinRoom(roomId: string, peerId: string) {
    const room = this.getOrCreateRoom(roomId);
    room.peers.add(peerId);
    this.peerRooms.set(peerId, roomId);
    this.logger.log(`Peer ${peerId} joined room ${roomId}`);
  }

  // 离开房间（用户离开面试房间）
  leaveRoom(roomId: string, peerId: string) {
    this.cleanupPeerResources(peerId);

    const room = this.rooms.get(roomId);
    if (room) {
      room.peers.delete(peerId);
      if (room.peers.size === 0) {
        this.rooms.delete(roomId);
      }
    }
    this.peerRooms.delete(peerId);
  }

  // 清理 peer 的所有资源（Transport、Producer、Consumer）
  async cleanupPeerResources(peerId: string): Promise<void> {
    this.logger.log(`Cleaning up resources for peer ${peerId}`);

    // 关闭所有 Producers
    const producerIds = this.peerProducers.get(peerId);
    if (producerIds) {
      for (const producerId of Array.from(producerIds)) {
        await this.closeProducer(producerId);
      }
      this.peerProducers.delete(peerId);
    }

    // 关闭所有 Consumers
    const consumerIds = this.peerConsumers.get(peerId);
    if (consumerIds) {
      for (const consumerId of Array.from(consumerIds)) {
        await this.closeConsumer(consumerId);
      }
      this.peerConsumers.delete(peerId);
    }

    // 关闭所有 Transports
    const transportIds = this.peerTransports.get(peerId);
    if (transportIds) {
      for (const transportId of Array.from(transportIds)) {
        const transport = this.transports.get(transportId);
        if (transport) {
          try {
            transport.close();
          } catch (error) {
            this.logger.error(`Error closing transport ${transportId}:`, error);
          }
          this.transports.delete(transportId);
          this.transportPeers.delete(transportId);
        }
      }
      this.peerTransports.delete(peerId);
    }

    this.logger.log(`Resources cleaned up for peer ${peerId}`);
  }

  // 根据 peerId 获取房间 ID
  getRoomIdByPeerId(peerId: string): string | undefined {
    return this.peerRooms.get(peerId);
  }
}
