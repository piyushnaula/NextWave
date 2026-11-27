import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { Logger } from 'nestjs-pino';
import { AppModule } from './app.module';
import { AppConfig } from './config/config.module';
import { RedisIoAdapter } from './realtime/redis-io.adapter';

async function bootstrap() {
  const app = await NestFactory.create(AppModule, { bufferLogs: true });
  const config = app.get(AppConfig);
  app.useLogger(app.get(Logger));
  app.setGlobalPrefix('api/v1', { exclude: ['metrics'] });
  app.use(helmet());
  app.use(cookieParser());
  app.enableCors({ origin: config.env.WEB_ORIGIN, credentials: true });
  // Behind Nginx: trust the first proxy so req.ip is the client address (rate limits, audit ip).
  app.getHttpAdapter().getInstance().set('trust proxy', 1);
  app.enableShutdownHooks();

  const io = new RedisIoAdapter(app, config.env.REDIS_URL, config.env.WEB_ORIGIN);
  await io.connectToRedis();
  app.useWebSocketAdapter(io);

  await app.listen(config.env.API_PORT);
  app.get(Logger).log(`NextWave API listening on :${config.env.API_PORT}`);
}

void bootstrap();
