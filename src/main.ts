import { NestFactory } from '@nestjs/core';
import { Logger, ValidationPipe } from '@nestjs/common';
import { AppModule } from './app.module';

async function bootstrap() {
  const logger = new Logger('Bootstrap');
  
  logger.log('========================================');
  logger.log('🚀 Starting Visual Interview Backend...');
  logger.log('========================================');
  
  const app = await NestFactory.create(AppModule, {
    logger: ['log', 'error', 'warn', 'debug', 'verbose'],
  });

  app.enableCors({
    origin: '*',
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
    credentials: true,
  });

  app.useGlobalPipes(new ValidationPipe({
    whitelist: true,
    transform: true,
    forbidNonWhitelisted: true,
  }));

  const port = process.env.PORT ?? 3000;
  await app.listen(port);

  logger.log('========================================');
  logger.log(`✅ Visual Interview Backend is running!`);
  logger.log(`📡 Server listening on port: ${port}`);
  logger.log(`🌐 WebSocket enabled for real-time communication`);
  logger.log(`📹 Mediasoup enabled for video/audio streaming`);
  logger.log('========================================');
}

void bootstrap();
