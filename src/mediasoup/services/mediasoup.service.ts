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
import type { RoomInfo, RoomInfoDto } from '../dto/mediasoup.dto';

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
    await this.initializeWorker();
    await this.createRouter();
  }

  onModuleDestroy() {
    this.cleanup();
  }

  private async initializeWorker() {
    try {
      this.worker = await mediasoup.createWorker({
        logLevel: 'warn',
        rtcMinPort: 10000,
        rtcMaxPort: 10100,
      });

      this.worker.on('died', () => {
        this.logger.error('Mediasoup worker died');
        process.exit(1);
      });

      this.logger.log('Mediasoup worker initialized');
    } catch (error) {
      this.logger.error('Failed to initialize mediasoup worker', error);
      throw error;
    }
  }

  private async createRouter() {
    try {
      const mediaCodecs = [
        {
          kind: 'audio' as const,
          mimeType: 'audio/opus',
          clockRate: 48000,
          channels: 2,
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
      this.logger.log('Mediasoup router created');
    } catch (error) {
      this.logger.error('Failed to create mediasoup router', error);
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

      // Add transport to room
      this.addTransportToRoom(roomId, transport.id);

      transport.on('@close', () => {
        this.onTransportClosed(transport);
      });

      this.logger.log(
        `Created ${transportType} transport (${direction}): ${transport.id} for room ${roomId}, peer ${peerId}`,
      );
      return transport;
    } catch (error) {
      this.logger.error('Failed to create transport', error);
      throw error;
    }
  }

  async connectTransport(
    transportId: string,
    dtlsParameters: DtlsParameters,
  ): Promise<void> {
    try {
      const transport = this.transports.get(transportId);
      if (!transport) {
        throw new Error('Transport not found');
      }

      await transport.connect({ dtlsParameters });
      this.logger.log(`Connected transport: ${transportId}`);
    } catch (error) {
      this.logger.error('Failed to connect transport', error);
      throw error;
    }
  }

  async createProducer(
    transportId: string,
    rtpParameters: RtpParameters,
    kind: 'audio' | 'video',
    roomId: string,
    peerId: string,
  ): Promise<Producer> {
    try {
      const transport = this.transports.get(transportId);
      if (!transport) {
        throw new Error('Transport not found');
      }

      const producer = await transport.produce({
        kind,
        rtpParameters,
      });

      this.producers.set(producer.id, producer);
      this.addProducerToRoom(roomId, producer.id);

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
  ): Promise<Consumer> {
    try {
      const transport = this.transports.get(transportId);
      if (!transport) {
        throw new Error('Transport not found');
      }

      const producer = this.producers.get(producerId);
      if (!producer) {
        throw new Error('Producer not found');
      }

      if (!this.router.canConsume({ producerId, rtpCapabilities })) {
        throw new Error('Cannot consume');
      }

      const consumer = await transport.consume({
        producerId,
        rtpCapabilities,
        paused: producer.kind === 'video',
      });

      this.consumers.set(consumer.id, consumer);
      this.addConsumerToRoom(roomId, consumer.id);

      consumer.on('transportclose', () => {
        void this.closeConsumer(consumer.id);
      });

      consumer.on('producerclose', () => {
        void this.closeConsumer(consumer.id);
      });

      consumer.on('@close', () => {
        this.onConsumerClosed(consumer);
      });

      this.logger.log(
        `Created consumer: ${consumer.id} for room ${roomId}, peer ${peerId}`,
      );
      return consumer;
    } catch (error) {
      this.logger.error('Failed to create consumer', error);
      throw error;
    }
  }

  async pauseProducer(producerId: string): Promise<void> {
    try {
      const producer = this.producers.get(producerId);
      if (!producer) {
        throw new Error('Producer not found');
      }

      await producer.pause();
      this.logger.log(`Paused producer: ${producerId}`);
    } catch (error) {
      this.logger.error('Failed to pause producer', error);
      throw error;
    }
  }

  async resumeProducer(producerId: string): Promise<void> {
    try {
      const producer = this.producers.get(producerId);
      if (!producer) {
        throw new Error('Producer not found');
      }

      await producer.resume();
      this.logger.log(`Resumed producer: ${producerId}`);
    } catch (error) {
      this.logger.error('Failed to resume producer', error);
      throw error;
    }
  }

  closeProducer(producerId: string): Promise<void> {
    try {
      const producer = this.producers.get(producerId);
      if (!producer) {
        return Promise.resolve();
      }

      producer.close();
      this.producers.delete(producerId);
      this.logger.log(`Closed producer: ${producerId}`);
      return Promise.resolve();
    } catch (error) {
      this.logger.error('Failed to close producer', error);
      return Promise.reject(
        error instanceof Error ? error : new Error(String(error)),
      );
    }
  }

  async pauseConsumer(consumerId: string): Promise<void> {
    try {
      const consumer = this.consumers.get(consumerId);
      if (!consumer) {
        throw new Error('Consumer not found');
      }

      await consumer.pause();
      this.logger.log(`Paused consumer: ${consumerId}`);
    } catch (error) {
      this.logger.error('Failed to pause consumer', error);
      throw error;
    }
  }

  async resumeConsumer(consumerId: string): Promise<void> {
    try {
      const consumer = this.consumers.get(consumerId);
      if (!consumer) {
        throw new Error('Consumer not found');
      }

      await consumer.resume();
      this.logger.log(`Resumed consumer: ${consumerId}`);
    } catch (error) {
      this.logger.error('Failed to resume consumer', error);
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
    this.logger.log('Cleaning up mediasoup resources...');

    for (const consumer of this.consumers.values()) {
      consumer.close();
    }
    this.consumers.clear();

    for (const producer of this.producers.values()) {
      producer.close();
    }
    this.producers.clear();

    for (const transport of this.transports.values()) {
      transport.close();
    }
    this.transports.clear();

    if (this.router) {
      this.router.close();
    }

    if (this.worker) {
      this.worker.close();
    }

    this.logger.log('Mediasoup cleanup completed');
  }

  onWorkerClosed(): void {
    this.logger.warn('Worker closed');
  }

  onRouterClosed(): void {
    this.logger.warn('Router closed');
  }

  onTransportClosed(transport: Transport): void {
    this.logger.log(`Transport closed: ${transport.id}`);
    this.transports.delete(transport.id);

    // Remove from room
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
    this.logger.log(`Producer closed: ${producer.id}`);
    this.producers.delete(producer.id);

    // Remove from all rooms
    for (const room of this.rooms.values()) {
      room.producers.delete(producer.id);
    }
  }

  onConsumerClosed(consumer: Consumer): void {
    this.logger.log(`Consumer closed: ${consumer.id}`);
    this.consumers.delete(consumer.id);

    // Remove from all rooms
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
        producers: new Set<string>(),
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

  private addProducerToRoom(roomId: string, producerId: string): void {
    const room = this.getOrCreateRoom(roomId);
    room.producers.add(producerId);
  }

  private addConsumerToRoom(roomId: string, consumerId: string): void {
    const room = this.getOrCreateRoom(roomId);
    room.consumers.add(consumerId);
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
      producers: Array.from(room.producers),
      consumers: Array.from(room.consumers),
    });
  }

  joinRoom(roomId: string, peerId: string): void {
    const room = this.getOrCreateRoom(roomId);
    room.peers.add(peerId);
    this.peerRooms.set(peerId, roomId);
    this.logger.log(`Peer ${peerId} joined room ${roomId}`);
  }

  leaveRoom(roomId: string, peerId: string): void {
    const room = this.rooms.get(roomId);
    if (room) {
      room.peers.delete(peerId);
      if (room.peers.size === 0) {
        this.rooms.delete(roomId);
        this.logger.log(`Room ${roomId} deleted (no peers left)`);
      }
    }
    this.peerRooms.delete(peerId);
    this.logger.log(`Peer ${peerId} left room ${roomId}`);
  }
}
