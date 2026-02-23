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

  // 创建传输通道（用于发送或接收媒体流）
  @Post('create-transport')
  async createTransport(@Body() createTransportDto: CreateTransportDto) {
    try {
      const transport = await this.mediasoupService.createTransport(
        createTransportDto.transportType,
        createTransportDto.direction,
        createTransportDto.roomId,
        createTransportDto.peerId,
      );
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
      return {
        success: false,
        error: error instanceof Error ? error.message : 'Unknown error',
      };
    }
  }

  // 获取路由器RTP能力（获取支持的媒体编解码器）
  @Get('router-rtp-capabilities')
  async getRouterRtpCapabilities() {
    try {
      const rtpCapabilities =
        await this.mediasoupService.getRouterRtpCapabilities();
      return {
        success: true,
        data: rtpCapabilities,
      };
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : 'Unknown error',
      };
    }
  }

  // 连接传输通道（建立DTLS连接）
  @Post('connect-transport')
  async connectTransport(@Body() connectTransportDto: ConnectTransportDto) {
    this.logger.log('🔗 POST /api/mediasoup/connect-transport');
    this.logger.log(`   - Transport ID: ${connectTransportDto.transportId}`);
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

  // 创建生产者（发送媒体流到服务器）
  @Post('create-producer')
  async createProducer(@Body() createProducerDto: CreateProducerDto) {
    try {
      const producer = await this.mediasoupService.createProducer(
        createProducerDto.transportId,
        createProducerDto.rtpParameters,
        createProducerDto.kind,
        createProducerDto.roomId,
        createProducerDto.peerId,
      );
      const response: ProducerResponseDto = {
        id: producer.id,
        kind: producer.kind,
      };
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
      return {
        success: true,
        data: response,
      };
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : 'Unknown error',
      };
    }
  }

  // 创建消费者（从服务器接收媒体流）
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

  // 暂停生产者（停止发送媒体流）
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

  // 恢复生产者（继续发送媒体流）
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

  // 关闭生产者（停止并清理媒体流）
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

  // 暂停消费者（停止接收媒体流）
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

  // 恢复消费者（继续接收媒体流）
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

  // 关闭消费者（停止并清理媒体流）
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

  // 获取房间信息（查看房间内的参与者、传输通道、生产者和消费者）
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

  // 加入房间（用户加入面试房间）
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

  // 离开房间（用户离开面试房间）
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
