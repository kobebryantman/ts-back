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
  kind: 'audio' | 'video' | 'screen';
  roomId: string;
  peerId: string;
}

export interface CreateConsumerDto {
  transportId: string;
  producerId: string;
  rtpCapabilities: RtpCapabilities;
  roomId: string;
  peerId: string;
  kind: 'audio' | 'video' | 'screen';
}

export interface TransportResponseDto {
  id: string;
  iceParameters: Record<string, unknown>;
  iceCandidates: Record<string, unknown>[];
  dtlsParameters: DtlsParameters;
}

export interface ProducerResponseDto {
  id: string;
  kind: 'audio' | 'video' | 'screen';
}

export interface ConsumerResponseDto {
  id: string;
  producerId: string;
  kind: 'audio' | 'video' | 'screen';
  rtpParameters: RtpParameters;
}

export interface ProducerInfo {
  producerId: string;
  kind: 'audio' | 'video' | 'screen';
  peerId: string;
}

export interface RoomProducerInfo {
  producerId: string;
  kind: 'audio' | 'video' | 'screen';
  peerId: string;
}

export interface RoomInfoDto {
  roomId: string;
  peers: string[];
  transports: string[];
  producers: ProducerInfo[];
  consumers: string[];
}

export interface RoomInfo {
  roomId: string;
  peers: Set<string>;
  transports: Set<string>;
  producers: Map<string, ProducerInfo>; // key: producerId
  consumers: Set<string>;
}
