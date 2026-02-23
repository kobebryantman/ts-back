import type {
  Worker,
  Router,
  Transport,
  Producer,
  Consumer,
  RtpCapabilities,
  DtlsParameters,
} from 'mediasoup/types';
import type { RoomInfoDto } from '../dto/mediasoup.dto';

export interface IMediasoupService {
  getWorker(): Promise<Worker>;
  getRouter(): Promise<Router>;

  createTransport(
    transportType: 'webRtc' | 'plain',
    direction: 'send' | 'recv',
    roomId: string,
    peerId: string,
  ): Promise<Transport>;
  connectTransport(
    transportId: string,
    dtlsParameters: DtlsParameters,
  ): Promise<void>;

  createProducer(
    transportId: string,
    rtpParameters: any,
    kind: 'audio' | 'video' | 'screen',
    roomId: string,
    peerId: string,
  ): Promise<Producer>;
  createConsumer(
    transportId: string,
    producerId: string,
    rtpCapabilities: RtpCapabilities,
    roomId: string,
    peerId: string,
    kind?: 'audio' | 'video' | 'screen',
  ): Promise<Consumer>;

  pauseProducer(producerId: string): Promise<void>;
  resumeProducer(producerId: string): Promise<void>;
  closeProducer(producerId: string): Promise<void>;

  pauseConsumer(consumerId: string): Promise<void>;
  resumeConsumer(consumerId: string): Promise<void>;
  closeConsumer(consumerId: string): Promise<void>;

  getRouterRtpCapabilities(): Promise<RtpCapabilities>;

  getRoomInfo(roomId: string): Promise<RoomInfoDto>;
  joinRoom(roomId: string, peerId: string): void;
  leaveRoom(roomId: string, peerId: string): void;

  // Room management
  addProducerToRoom(
    roomId: string,
    producerId: string,
    kind: 'audio' | 'video' | 'screen',
    peerId: string,
  ): void;
  removeProducerFromRoom(roomId: string, producerId: string): void;
  addConsumerToRoom(roomId: string, consumerId: string): void;
  removeConsumerFromRoom(roomId: string, consumerId: string): void;

  // Resource cleanup
  cleanupPeerResources(peerId: string): Promise<void>;
  getRoomIdByPeerId(peerId: string): string | undefined;

  onWorkerClosed(worker: Worker): void;
  onRouterClosed(router: Router): void;
  onTransportClosed(transport: Transport): void;
  onProducerClosed(producer: Producer): void;
  onConsumerClosed(consumer: Consumer): void;
}
