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
  private peerRooms = new Map<string, string>(); // peerId -> roomId
  private transportPeers = new Map<string, string>(); // transportId -> peerId

  async onModuleInit() {
    this.logger.log('========================================');
    this.logger.log('🔧 Initializing Mediasoup Service...');
    this.logger.log('========================================');
    await this.initializeWorker();
    await this.createRouter();
    this.logger.log('========================================');
    this.logger.log('✅ Mediasoup Service initialized successfully');
    this.logger.log('========================================');
  }

  onModuleDestroy() {
    this.cleanup();
  }

  private async initializeWorker() {
    try {
      this.logger.log('📦 Creating Mediasoup worker...');
      this.logger.log(`   - RTC Port Range: 10000-20000`);
      this.logger.log(`   - Log Level: warn`);
      
      this.worker = await mediasoup.createWorker({
        logLevel: 'warn',
        rtcMinPort: 10000,
        rtcMaxPort: 20000,
      });

      this.worker.on('died', () => {
        this.logger.error('💀 Mediasoup worker died unexpectedly!');
        process.exit(1);
      });

      this.logger.log('✅ Mediasoup worker initialized successfully');
    } catch (error) {
      this.logger.error('❌ Failed to initialize mediasoup worker', error);
      throw error;
    }
  }

  private async createRouter() {
    try {
      this.logger.log('🌐 Creating Mediasoup router...');
      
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
        {
          kind: 'video' as const,
          mimeType: 'video/VP8',
          clockRate: 90000,
          parameters: {
            'x-google-start-bitrate': 1000,
          },
        },
      ];

      this.router = await this.worker.createRouter({ mediaCodecs });
      this.logger.log('✅ Mediasoup router created successfully');
      this.logger.log(`   - Audio Codec: audio/opus (48000 Hz, 2 channels)`);
      this.logger.log(`   - Audio Codec: audio/PCMU (8000 Hz, 1 channel)`);
      this.logger.log(`   - Audio Codec: audio/PCMA (8000 Hz, 1 channel)`);
      this.logger.log(`   - Video Codec: video/VP8 (90000 Hz)`);
    } catch (error) {
      this.logger.error('❌ Failed to create mediasoup router', error);
      throw error;
    }
  }

  getWorker(): Promise<Worker> {
    return Promise.resolve(this.worker);
  }

  getRouter(): Promise<Router> {
    return Promise.resolve(this.router);
  }

  async createTransport(
    transportType: 'webRtc' | 'plain',
    direction: 'send' | 'recv',
    roomId: string,
    peerId: string,
  ): Promise<Transport> {
    try {
      this.logger.log(`� Creating ${transportType} transport (${direction})...`);
      this.logger.log(`   - Room ID: ${roomId}`);
      this.logger.log(`   - Peer ID: ${peerId}`);
      
      let transport: Transport;

      if (transportType === 'webRtc') {
        if (direction === 'send') {
          transport = await this.router.createWebRtcTransport({
            listenIps: [{ ip: '127.0.0.1' }],
            enableUdp: true,
            enableTcp: true,
            preferUdp: true,
          });
        } else {
          transport = await this.router.createWebRtcTransport({
            listenIps: [{ ip: '127.0.0.1' }],
            enableUdp: true,
            enableTcp: true,
            preferUdp: true,
          });
        }
      } else {
        transport = await this.router.createPlainTransport({
          listenIp: { ip: '127.0.0.1' },
        });
      }

      this.transports.set(transport.id, transport);
      this.transportPeers.set(transport.id, peerId);

      this.addTransportToRoom(roomId, transport.id);

      transport.on('@close', () => {
        this.onTransportClosed(transport);
      });

      this.logger.log(`✅ Created ${transportType} transport (${direction}): ${transport.id}`);
      this.logger.log(`   - Total transports: ${this.transports.size}`);
      return transport;
    } catch (error) {
      this.logger.error(`❌ Failed to create ${transportType} transport`, error);
      throw error;
    }
  }

  async connectTransport(
    transportId: string,
    dtlsParameters: DtlsParameters,
  ): Promise<void> {
    try {
      this.logger.log(`🔗 Connecting transport: ${transportId}...`);
      const transport = this.transports.get(transportId);
      if (!transport) {
        throw new Error('Transport not found');
      }

      await transport.connect({ dtlsParameters });
      this.logger.log(`✅ Connected transport: ${transportId}`);
    } catch (error) {
      this.logger.error(`❌ Failed to connect transport: ${transportId}`, error);
      throw error;
    }
  }

  async createProducer(
    transportId: string,
    rtpParameters: RtpParameters,
    kind: 'audio' | 'video' | 'screen',
    roomId: string,
    peerId: string,
  ): Promise<Producer> {
    try {
      const transport = this.transports.get(transportId);
      if (!transport) {
        throw new Error('Transport not found');
      }

      // mediasoup 只支持 'audio' 和 'video'，screen 也是一种 video
      const actualKind = kind === 'screen' ? 'video' : kind;

      this.logger.log(`🔍 [DEBUG] Creating producer with kind: ${actualKind}`);
      this.logger.log(`🔍 [DEBUG] RTP parameters:`, JSON.stringify(rtpParameters, null, 2));

      const producer = await transport.produce({
        kind: actualKind,
        rtpParameters,
      });

      this.logger.log(`🔍 [DEBUG] Producer created:`, {
        id: producer.id,
        kind: producer.kind,
        type: typeof producer
      });

      this.producers.set(producer.id, producer);
      // screen 类型在内部也存储为 video，但保留原始 kind 信息
      const storeKind = kind === 'screen' ? 'video' : kind;
      this.addProducerToRoomInternal(roomId, producer.id, storeKind, peerId);

      producer.on('transportclose', () => {
        void this.closeProducer(producer.id);
      });

      producer.on('@close', () => {
        this.onProducerClosed(producer);
      });

      this.logger.log(
        `Created producer: ${producer.id} (${kind}) for room ${roomId}, peer ${peerId}`,
      );
      return producer;
    } catch (error) {
      this.logger.error('Failed to create producer', error);
      throw error;
    }
  }

  async createConsumer(
    transportId: string,
    producerId: string,
    rtpCapabilities: RtpCapabilities,
    roomId: string,
    peerId: string,
    kind: 'audio' | 'video' | 'screen' = 'video',
  ): Promise<Consumer> {
    try {
      this.logger.log(`🎥 Creating consumer...`);
      this.logger.log(`   - Room ID: ${roomId}`);
      this.logger.log(`   - Peer ID: ${peerId}`);
      this.logger.log(`   - Transport ID: ${transportId}`);
      this.logger.log(`   - Producer ID: ${producerId}`);
      this.logger.log(`   - Kind: ${kind}`);
      
      console.log('🔍 [DEBUG] createConsumer called with:', { transportId, producerId, roomId, peerId, kind });
      
      const transport = this.transports.get(transportId);
      if (!transport) {
        this.logger.error('❌ Transport not found');
        console.error('❌ [DEBUG] Transport not found:', transportId);
        console.error('🔍 [DEBUG] Available transports:', Array.from(this.transports.keys()));
        throw new Error('Transport not found');
      }

      const producer = this.producers.get(producerId);
      if (!producer) {
        this.logger.error('❌ Producer not found');
        console.error('❌ [DEBUG] Producer not found:', producerId);
        console.error('🔍 [DEBUG] Available producers:', Array.from(this.producers.keys()));
        throw new Error('Producer not found');
      }

      console.log('🔍 [DEBUG] Producer found:', producer);
      console.log('🔍 [DEBUG] Producer kind:', producer.kind);

      if (!this.router.canConsume({ producerId, rtpCapabilities })) {
        this.logger.error('❌ Cannot consume');
        console.error('❌ [DEBUG] Cannot consume, router.canConsume returned false');
        throw new Error('Cannot consume');
      }

      // 根据类型决定是否暂停 consumer
      // 屏幕共享不应该被暂停，普通视频可以暂停
      // 注意：在 mediasoup 中 producer.kind 只能是 'audio' 或 'video'
      // 'screen' 是通过参数传递的业务类型，实际也是 video
      const paused = kind === 'video';

      console.log('🔍 [DEBUG] Creating consumer with paused:', paused, 'for kind:', kind);

      const consumer = await transport.consume({
        producerId,
        rtpCapabilities,
        paused,
      });

      this.consumers.set(consumer.id, consumer);
      this.addConsumerToRoomInternal(roomId, consumer.id);

      consumer.on('transportclose', () => {
        void this.closeConsumer(consumer.id);
      });

      consumer.on('producerclose', () => {
        void this.closeConsumer(consumer.id);
      });

      consumer.on('@close', () => {
        this.onConsumerClosed(consumer);
      });

      this.logger.log(`✅ Created consumer: ${consumer.id}`);
      this.logger.log(`   - Total consumers: ${this.consumers.size}`);
      return consumer;
    } catch (error) {
      this.logger.error(`❌ Failed to create consumer`, error);
      console.error('❌ [DEBUG] Failed to create consumer:', error);
      throw error;
    }
  }

  async pauseProducer(producerId: string): Promise<void> {
    try {
      this.logger.log(`⏸️  Pausing producer: ${producerId}`);
      const producer = this.producers.get(producerId);
      if (!producer) {
        throw new Error('Producer not found');
      }

      await producer.pause();
      this.logger.log(`✅ Producer paused: ${producerId}`);
    } catch (error) {
      this.logger.error(`❌ Failed to pause producer: ${producerId}`, error);
      throw error;
    }
  }

  async resumeProducer(producerId: string): Promise<void> {
    try {
      this.logger.log(`▶️  Resuming producer: ${producerId}`);
      const producer = this.producers.get(producerId);
      if (!producer) {
        throw new Error('Producer not found');
      }

      await producer.resume();
      this.logger.log(`✅ Producer resumed: ${producerId}`);
    } catch (error) {
      this.logger.error(`❌ Failed to resume producer: ${producerId}`, error);
      throw error;
    }
  }

  closeProducer(producerId: string): Promise<void> {
    try {
      this.logger.log(`🔴 Closing producer: ${producerId}`);
      const producer = this.producers.get(producerId);
      if (!producer) {
        return Promise.resolve();
      }

      producer.close();
      this.producers.delete(producerId);
      this.logger.log(`✅ Producer closed: ${producerId}`);
      this.logger.log(`   - Remaining producers: ${this.producers.size}`);
      return Promise.resolve();
    } catch (error) {
      this.logger.error(`❌ Failed to close producer: ${producerId}`, error);
      return Promise.reject(
        error instanceof Error ? error : new Error(String(error)),
      );
    }
  }

  async pauseConsumer(consumerId: string): Promise<void> {
    try {
      this.logger.log(`⏸️  Pausing consumer: ${consumerId}`);
      const consumer = this.consumers.get(consumerId);
      if (!consumer) {
        throw new Error('Consumer not found');
      }

      await consumer.pause();
      this.logger.log(`✅ Consumer paused: ${consumerId}`);
    } catch (error) {
      this.logger.error(`❌ Failed to pause consumer: ${consumerId}`, error);
      throw error;
    }
  }

  async resumeConsumer(consumerId: string): Promise<void> {
    try {
      this.logger.log(`▶️  Resuming consumer: ${consumerId}`);
      const consumer = this.consumers.get(consumerId);
      if (!consumer) {
        throw new Error('Consumer not found');
      }

      await consumer.resume();
      this.logger.log(`✅ Consumer resumed: ${consumerId}`);
    } catch (error) {
      this.logger.error(`❌ Failed to resume consumer: ${consumerId}`, error);
      throw error;
    }
  }

  closeConsumer(consumerId: string): Promise<void> {
    try {
      const consumer = this.consumers.get(consumerId);
      if (!consumer) {
        return Promise.resolve();
      }

      consumer.close();
      this.consumers.delete(consumerId);
      this.logger.log(`Closed consumer: ${consumerId}`);
      return Promise.resolve();
    } catch (error) {
      this.logger.error('Failed to close consumer', error);
      return Promise.reject(
        error instanceof Error ? error : new Error(String(error)),
      );
    }
  }

  getRouterRtpCapabilities(): Promise<RtpCapabilities> {
    return Promise.resolve(this.router.rtpCapabilities);
  }

  private closeTransport(transportId: string): void {
    const transport = this.transports.get(transportId);
    if (transport) {
      transport.close();
      this.transports.delete(transportId);
    }
  }

  private cleanup(): void {
    this.logger.log('========================================');
    this.logger.log('🧹 Cleaning up mediasoup resources...');
    this.logger.log('========================================');
    
    this.logger.log(`   - Closing ${this.consumers.size} consumers...`);
    for (const consumer of this.consumers.values()) {
      consumer.close();
    }
    this.consumers.clear();

    this.logger.log(`   - Closing ${this.producers.size} producers...`);
    for (const producer of this.producers.values()) {
      producer.close();
    }
    this.producers.clear();

    this.logger.log(`   - Closing ${this.transports.size} transports...`);
    for (const transport of this.transports.values()) {
      transport.close();
    }
    this.transports.clear();

    this.logger.log(`   - Closing router...`);
    if (this.router) {
      this.router.close();
    }

    this.logger.log(`   - Closing worker...`);
    if (this.worker) {
      this.worker.close();
    }

    this.logger.log('========================================');
    this.logger.log('✅ Mediasoup cleanup completed');
    this.logger.log('========================================');
  }

  onWorkerClosed(): void {
    this.logger.warn('⚠️  Worker closed');
  }

  onRouterClosed(): void {
    this.logger.warn('⚠️  Router closed');
  }

  onTransportClosed(transport: Transport): void {
    this.logger.log(`🔌 Transport closed: ${transport.id}`);
    this.transports.delete(transport.id);

    const peerId = this.transportPeers.get(transport.id);
    if (peerId) {
      this.transportPeers.delete(transport.id);
      const roomId = this.peerRooms.get(peerId);
      if (roomId) {
        const room = this.rooms.get(roomId);
        if (room) {
          room.transports.delete(transport.id);
        }
      }
    }
  }

  onProducerClosed(producer: Producer): void {
    this.logger.log(`🎬 Producer closed: ${producer.id}`);
    this.producers.delete(producer.id);

    for (const room of this.rooms.values()) {
      room.producers.delete(producer.id);
    }
  }

  onConsumerClosed(consumer: Consumer): void {
    this.logger.log(`🎥 Consumer closed: ${consumer.id}`);
    this.consumers.delete(consumer.id);

    for (const room of this.rooms.values()) {
      room.consumers.delete(consumer.id);
    }
  }

  // Room management methods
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

  private addTransportToRoom(roomId: string, transportId: string): void {
    const room = this.getOrCreateRoom(roomId);
    room.transports.add(transportId);
  }

  private addProducerToRoomInternal(roomId: string, producerId: string, kind: 'audio' | 'video' | 'screen', peerId: string = ''): void {
    const room = this.getOrCreateRoom(roomId);
    // 存储时保留原始 kind（包括 'screen'），因为前端需要知道业务类型
    room.producers.set(producerId, { producerId, kind, peerId });
  }

  private addConsumerToRoomInternal(roomId: string, consumerId: string): void {
    const room = this.getOrCreateRoom(roomId);
    room.consumers.add(consumerId);
  }

  // Public methods for gateway
  addProducerToRoom(roomId: string, producerId: string, kind: 'audio' | 'video' | 'screen', peerId: string): void {
    const room = this.getOrCreateRoom(roomId);
    room.producers.set(producerId, { producerId, kind, peerId });
    
    console.log('🔍 [DEBUG] addProducerToRoom called with:', { roomId, producerId, kind, peerId });
    console.log('🔍 [DEBUG] Current producers in map:', Array.from(this.producers.keys()));
    console.log('🔍 [DEBUG] Producer exists in map:', this.producers.has(producerId));
    
    // 检查 producer 是否存在于 this.producers Map 中
    // 如果不存在，这可能是通过 screen-share-started 事件通知的
    // 我们需要确保它存在，否则其他用户无法创建 consumer
    if (!this.producers.has(producerId)) {
      this.logger.warn(`⚠️ Producer ${producerId} not found in producers map, creating placeholder`);
      // 创建一个占位符 producer 对象，确保 consumer 创建时能找到它
      // 注意：这只是一个临时解决方案，更好的做法是确保所有 producer 都通过 createProducer 方法创建
      this.producers.set(producerId, {
        id: producerId,
        kind: kind as 'audio' | 'video',
        closed: false,
        close: () => {
          this.producers.delete(producerId);
        }
      } as any);
      
      console.log('🔍 [DEBUG] Created placeholder producer for:', producerId);
    }
    
    this.logger.log(`📤 Producer ${producerId} (${kind}) added to room ${roomId} by ${peerId}`);
  }

  removeProducerFromRoom(roomId: string, producerId: string): void {
    const room = this.rooms.get(roomId);
    if (room) {
      room.producers.delete(producerId);
      this.logger.log(`📤 Producer ${producerId} removed from room ${roomId}`);
    }
  }

  addConsumerToRoom(roomId: string, consumerId: string): void {
    const room = this.getOrCreateRoom(roomId);
    room.consumers.add(consumerId);
    this.logger.log(`📥 Consumer ${consumerId} added to room ${roomId}`);
  }

  removeConsumerFromRoom(roomId: string, consumerId: string): void {
    const room = this.rooms.get(roomId);
    if (room) {
      room.consumers.delete(consumerId);
      this.logger.log(`📥 Consumer ${consumerId} removed from room ${roomId}`);
    }
  }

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

  joinRoom(roomId: string, peerId: string): void {
    const room = this.getOrCreateRoom(roomId);
    room.peers.add(peerId);
    this.peerRooms.set(peerId, roomId);
    this.logger.log(`👤 Peer ${peerId} joined room ${roomId}`);
    this.logger.log(`   - Room ${roomId} now has ${room.peers.size} peer(s)`);
  }

  leaveRoom(roomId: string, peerId: string): void {
    const room = this.rooms.get(roomId);
    if (room) {
      room.peers.delete(peerId);
      if (room.peers.size === 0) {
        this.rooms.delete(roomId);
        this.logger.log(`🗑️  Room ${roomId} deleted (no peers left)`);
      } else {
        this.logger.log(`👤 Peer ${peerId} left room ${roomId}`);
        this.logger.log(`   - Room ${roomId} now has ${room.peers.size} peer(s)`);
      }
    }
    this.peerRooms.delete(peerId);
  }
}
