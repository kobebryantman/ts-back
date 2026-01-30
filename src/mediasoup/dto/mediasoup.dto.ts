import type {
  DtlsParameters,
  RtpParameters,
  RtpCapabilities,
} from 'mediasoup/types';

export interface CreateTransportDto {
  transportType: 'webRtc' | 'plain';
  direction: 'send' | 'recv';
  roomId: string;
  peerId: string;
}

export interface ConnectTransportDto {
  transportId: string;
  dtlsParameters: DtlsParameters;
}

export interface CreateProducerDto {
  transportId: string;
  rtpParameters: RtpParameters;
  kind: 'audio' | 'video';
  roomId: string;
  peerId: string;
}

export interface CreateConsumerDto {
  transportId: string;
  producerId: string;
  rtpCapabilities: RtpCapabilities;
  roomId: string;
  peerId: string;
}

export interface TransportResponseDto {
  id: string;
  iceParameters: Record<string, unknown>;
  iceCandidates: Record<string, unknown>[];
  dtlsParameters: DtlsParameters;
}

export interface ProducerResponseDto {
  id: string;
  kind: 'audio' | 'video';
}

export interface ConsumerResponseDto {
  id: string;
  producerId: string;
  kind: 'audio' | 'video';
  rtpParameters: RtpParameters;
}

export interface RoomInfoDto {
  roomId: string;
  peers: string[];
  transports: string[];
  producers: string[];
  consumers: string[];
}

export interface RoomInfo {
  roomId: string;
  peers: Set<string>;
  transports: Set<string>;
  producers: Set<string>;
  consumers: Set<string>;
}
