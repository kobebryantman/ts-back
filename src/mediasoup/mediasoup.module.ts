import { Module } from '@nestjs/common';
import { MediasoupService } from './services/mediasoup.service';
import { MediasoupController } from './controllers/mediasoup.controller';
import { MediasoupGateway } from './gateways/mediasoup.gateway';

@Module({
  controllers: [MediasoupController],
  providers: [MediasoupService, MediasoupGateway],
  exports: [MediasoupService],
})
export class MediasoupModule {}
