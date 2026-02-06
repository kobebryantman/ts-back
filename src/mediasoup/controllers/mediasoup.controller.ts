import { Controller, Get, Post, Body, Param, Logger } from '@nestjs/common';
import { MediasoupService } from '../services/mediasoup.service';
import { MediasoupGateway } from '../gateways/mediasoup.gateway';
import type {
  CreateTransportDto,
  ConnectTransportDto,
  CreateProducerDto,
  CreateConsumerDto,
  TransportResponseDto,
  ProducerResponseDto,
  ConsumerResponseDto,
} from '../dto/mediasoup.dto';
import type { WebRtcTransport } from 'mediasoup/types';

@Controller('api/mediasoup')
export class MediasoupController {
  private readonly logger = new Logger(MediasoupController.name);

  constructor(
    private readonly mediasoupService: MediasoupService,
    private readonly mediasoupGateway: MediasoupGateway,
  ) {}

  @Get('router-rtp-capabilities')
  async getRouterRtpCapabilities() {
    this.logger.log('========================================');
    this.logger.log('📡 GET /api/mediasoup/router-rtp-capabilities');
    this.logger.log('========================================');
    try {
      const rtpCapabilities =
        await this.mediasoupService.getRouterRtpCapabilities();
      this.logger.log('✅ Router RTP capabilities retrieved successfully');
      return {
        success: true,
        data: rtpCapabilities,
      };
    } catch (error) {
      this.logger.error('❌ Failed to get router RTP capabilities', error);
      return {
        success: false,
        error: error instanceof Error ? error.message : 'Unknown error',
      };
    }
  }

  @Post('create-transport')
  async createTransport(@Body() createTransportDto: CreateTransportDto) {
    try {
      const transport = await this.mediasoupService.createTransport(
        createTransportDto.transportType,
        createTransportDto.direction,
        createTransportDto.roomId,
        createTransportDto.peerId,
      );

      // Cast to WebRtcTransport to access specific properties
      const webRtcTransport = transport as WebRtcTransport;

      const response: TransportResponseDto = {
        id: transport.id,
        iceParameters: webRtcTransport.iceParameters,
        iceCandidates: webRtcTransport.iceCandidates,
        dtlsParameters: webRtcTransport.dtlsParameters,
      };

      return {
        success: true,
        data: response,
      };
    } catch (error) {
      this.logger.error('Failed to create transport', error);
      return {
        success: false,
        error: error instanceof Error ? error.message : 'Unknown error',
      };
    }
  }

  @Post('connect-transport')
  async connectTransport(@Body() connectTransportDto: ConnectTransportDto) {
    this.logger.log('========================================');
    this.logger.log('🔗 POST /api/mediasoup/connect-transport');
    this.logger.log(`   - Transport ID: ${connectTransportDto.transportId}`);
    this.logger.log('========================================');
    try {
      await this.mediasoupService.connectTransport(
        connectTransportDto.transportId,
        connectTransportDto.dtlsParameters,
      );

      this.logger.log(
        `✅ Transport connected successfully: ${connectTransportDto.transportId}`,
      );
      return {
        success: true,
        message: 'Transport connected successfully',
      };
    } catch (error) {
      this.logger.error('❌ Failed to connect transport', error);
      return {
        success: false,
        error: error instanceof Error ? error.message : 'Unknown error',
      };
    }
  }

  @Post('create-producer')
  async createProducer(@Body() createProducerDto: CreateProducerDto) {
    this.logger.log('========================================');
    this.logger.log('🎬 POST /api/mediasoup/create-producer');
    this.logger.log(`   - Transport ID: ${createProducerDto.transportId}`);
    this.logger.log(`   - Kind: ${createProducerDto.kind}`);
    this.logger.log(`   - Room ID: ${createProducerDto.roomId}`);
    this.logger.log(`   - Peer ID: ${createProducerDto.peerId}`);
    this.logger.log('========================================');
    try {
      const producer = await this.mediasoupService.createProducer(
        createProducerDto.transportId,
        createProducerDto.rtpParameters,
        createProducerDto.kind,
        createProducerDto.roomId,
        createProducerDto.peerId,
      );

      this.logger.log(`🔍 [DEBUG] Producer object:`, {
        id: producer.id,
        kind: producer.kind,
        type: typeof producer,
      });

      const response: ProducerResponseDto = {
        id: producer.id,
        kind: producer.kind,
      };

      this.logger.log(`🔍 [DEBUG] Response DTO:`, response);

      // 广播 new-producer 事件到房间内的其他用户
      // 使用原始 kind（可能是 'screen'）而不是 producer.kind（只能是 'audio' 或 'video'）
      await this.mediasoupGateway.broadcastToRoom(
        createProducerDto.roomId,
        'new-producer',
        {
          roomId: createProducerDto.roomId,
          peerId: createProducerDto.peerId,
          producerId: producer.id,
          kind: createProducerDto.kind,
        },
      );

      this.logger.log(`✅ Producer created successfully: ${producer.id}`);
      return {
        success: true,
        data: response,
      };
    } catch (error) {
      this.logger.error('❌ Failed to create producer', error);
      return {
        success: false,
        error: error instanceof Error ? error.message : 'Unknown error',
      };
    }
  }

  @Post('create-consumer')
  async createConsumer(@Body() createConsumerDto: CreateConsumerDto) {
    try {
      const consumer = await this.mediasoupService.createConsumer(
        createConsumerDto.transportId,
        createConsumerDto.producerId,
        createConsumerDto.rtpCapabilities,
        createConsumerDto.roomId,
        createConsumerDto.peerId,
        createConsumerDto.kind,
      );

      // 恢复 consumer 以开始接收数据
      // 在 mediasoup 中，consumer 需要前后端都 resume 才能正常工作
      await consumer.resume();
      this.logger.log(`✅ Consumer resumed: ${consumer.id}`);

      const response: ConsumerResponseDto = {
        id: consumer.id,
        producerId: consumer.producerId,
        kind: consumer.kind,
        rtpParameters: consumer.rtpParameters,
      };

      return {
        success: true,
        data: response,
      };
    } catch (error) {
      this.logger.error('Failed to create consumer', error);
      return {
        success: false,
        error: error instanceof Error ? error.message : 'Unknown error',
      };
    }
  }

  @Post('pause-producer/:producerId')
  async pauseProducer(@Param('producerId') producerId: string) {
    this.logger.log('========================================');
    this.logger.log('⏸️  POST /api/mediasoup/pause-producer/:producerId');
    this.logger.log(`   - Producer ID: ${producerId}`);
    this.logger.log('========================================');
    try {
      await this.mediasoupService.pauseProducer(producerId);
      this.logger.log(`✅ Producer paused successfully: ${producerId}`);
      return {
        success: true,
        message: 'Producer paused successfully',
      };
    } catch (error) {
      this.logger.error(`❌ Failed to pause producer: ${producerId}`, error);
      return {
        success: false,
        error: error instanceof Error ? error.message : 'Unknown error',
      };
    }
  }

  @Post('resume-producer/:producerId')
  async resumeProducer(@Param('producerId') producerId: string) {
    this.logger.log('========================================');
    this.logger.log('▶️  POST /api/mediasoup/resume-producer/:producerId');
    this.logger.log(`   - Producer ID: ${producerId}`);
    this.logger.log('========================================');
    try {
      await this.mediasoupService.resumeProducer(producerId);
      this.logger.log(`✅ Producer resumed successfully: ${producerId}`);
      return {
        success: true,
        message: 'Producer resumed successfully',
      };
    } catch (error) {
      this.logger.error(`❌ Failed to resume producer: ${producerId}`, error);
      return {
        success: false,
        error: error instanceof Error ? error.message : 'Unknown error',
      };
    }
  }

  @Post('close-producer/:producerId')
  async closeProducer(@Param('producerId') producerId: string) {
    this.logger.log('========================================');
    this.logger.log('🔴 POST /api/mediasoup/close-producer/:producerId');
    this.logger.log(`   - Producer ID: ${producerId}`);
    this.logger.log('========================================');
    try {
      await this.mediasoupService.closeProducer(producerId);
      this.logger.log(`✅ Producer closed successfully: ${producerId}`);
      return {
        success: true,
        message: 'Producer closed successfully',
      };
    } catch (error) {
      this.logger.error(`❌ Failed to close producer: ${producerId}`, error);
      return {
        success: false,
        error: error instanceof Error ? error.message : 'Unknown error',
      };
    }
  }

  @Post('pause-consumer/:consumerId')
  async pauseConsumer(@Param('consumerId') consumerId: string) {
    this.logger.log('========================================');
    this.logger.log('⏸️  POST /api/mediasoup/pause-consumer/:consumerId');
    this.logger.log(`   - Consumer ID: ${consumerId}`);
    this.logger.log('========================================');
    try {
      await this.mediasoupService.pauseConsumer(consumerId);
      this.logger.log(`✅ Consumer paused successfully: ${consumerId}`);
      return {
        success: true,
        message: 'Consumer paused successfully',
      };
    } catch (error) {
      this.logger.error(`❌ Failed to pause consumer: ${consumerId}`, error);
      return {
        success: false,
        error: error instanceof Error ? error.message : 'Unknown error',
      };
    }
  }

  @Post('resume-consumer/:consumerId')
  async resumeConsumer(@Param('consumerId') consumerId: string) {
    this.logger.log('========================================');
    this.logger.log('▶️  POST /api/mediasoup/resume-consumer/:consumerId');
    this.logger.log(`   - Consumer ID: ${consumerId}`);
    this.logger.log('========================================');
    try {
      await this.mediasoupService.resumeConsumer(consumerId);
      this.logger.log(`✅ Consumer resumed successfully: ${consumerId}`);
      return {
        success: true,
        message: 'Consumer resumed successfully',
      };
    } catch (error) {
      this.logger.error(`❌ Failed to resume consumer: ${consumerId}`, error);
      return {
        success: false,
        error: error instanceof Error ? error.message : 'Unknown error',
      };
    }
  }

  @Post('close-consumer/:consumerId')
  async closeConsumer(@Param('consumerId') consumerId: string) {
    this.logger.log('========================================');
    this.logger.log('🔴 POST /api/mediasoup/close-consumer/:consumerId');
    this.logger.log(`   - Consumer ID: ${consumerId}`);
    this.logger.log('========================================');
    try {
      await this.mediasoupService.closeConsumer(consumerId);
      this.logger.log(`✅ Consumer closed successfully: ${consumerId}`);
      return {
        success: true,
        message: 'Consumer closed successfully',
      };
    } catch (error) {
      this.logger.error(`❌ Failed to close consumer: ${consumerId}`, error);
      return {
        success: false,
        error: error instanceof Error ? error.message : 'Unknown error',
      };
    }
  }

  @Get('room-info/:roomId')
  async getRoomInfo(@Param('roomId') roomId: string) {
    this.logger.log('========================================');
    this.logger.log('📊 GET /api/mediasoup/room-info/:roomId');
    this.logger.log(`   - Room ID: ${roomId}`);
    this.logger.log('========================================');
    try {
      const roomInfo = await this.mediasoupService.getRoomInfo(roomId);
      this.logger.log(`✅ Room info retrieved successfully for room ${roomId}`);
      this.logger.log(`   - Peers: ${roomInfo.peers.length}`);
      this.logger.log(`   - Transports: ${roomInfo.transports.length}`);
      this.logger.log(`   - Producers: ${roomInfo.producers.length}`);
      this.logger.log(`   - Consumers: ${roomInfo.consumers.length}`);
      return {
        success: true,
        data: roomInfo,
      };
    } catch (error) {
      this.logger.error(
        `❌ Failed to get room info for room ${roomId}`,
        error instanceof Error ? error.message : 'Unknown error',
      );
      return {
        success: false,
        error: error instanceof Error ? error.message : 'Unknown error',
      };
    }
  }

  @Post('join-room/:roomId/:peerId')
  async joinRoom(
    @Param('roomId') roomId: string,
    @Param('peerId') peerId: string,
  ) {
    this.logger.log('========================================');
    this.logger.log('🚪 POST /api/mediasoup/join-room/:roomId/:peerId');
    this.logger.log(`   - Room ID: ${roomId}`);
    this.logger.log(`   - Peer ID: ${peerId}`);
    this.logger.log('========================================');
    try {
      this.mediasoupService.joinRoom(roomId, peerId);

      await this.mediasoupGateway.broadcastToRoom(roomId, 'user-joined', {
        roomId,
        peerId,
      });

      this.logger.log(`✅ Peer ${peerId} joined room ${roomId} successfully`);
      return {
        success: true,
        message: `Peer ${peerId} joined room ${roomId}`,
      };
    } catch (error) {
      this.logger.error('❌ Failed to join room', error);
      return {
        success: false,
        error: error instanceof Error ? error.message : 'Unknown error',
      };
    }
  }

  @Post('leave-room/:roomId/:peerId')
  async leaveRoom(
    @Param('roomId') roomId: string,
    @Param('peerId') peerId: string,
  ) {
    this.logger.log('========================================');
    this.logger.log('🚪 POST /api/mediasoup/leave-room/:roomId/:peerId');
    this.logger.log(`   - Room ID: ${roomId}`);
    this.logger.log(`   - Peer ID: ${peerId}`);
    this.logger.log('========================================');
    try {
      this.mediasoupService.leaveRoom(roomId, peerId);

      await this.mediasoupGateway.broadcastToRoom(roomId, 'user-left', {
        roomId,
        peerId,
      });

      this.logger.log(`✅ Peer ${peerId} left room ${roomId} successfully`);
      return {
        success: true,
        message: `Peer ${peerId} left room ${roomId}`,
      };
    } catch (error) {
      this.logger.error('❌ Failed to leave room', error);
      return {
        success: false,
        error: error instanceof Error ? error.message : 'Unknown error',
      };
    }
  }
}
