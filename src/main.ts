import * as dotenv from 'dotenv';
dotenv.config();

import cookieParser from 'cookie-parser';
import session from 'express-session';

import connectRedis from 'connect-redis';
import { REDIS_CLIENT } from '@configs/redis/redis.module';

import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';

import { SeedCommand } from '../seed/commands/seed.command';
import { SeedsModule } from '../seed/seed.module';
import { AppModule } from './app.module';
import { CUSTOMER_REPOSITORY_INTERFACE_NAME, PROVIDER_REPOSITORY_INTERFACE_NAME } from '@core/constants/repository.constant';
import type { ILoggerFactory } from '@core/logger/interface/logger-factory.interface';
import { LOGGER_FACTORY } from '@core/logger/interface/logger-factory.interface';
import type { ICustomerRepository } from '@core/repositories/interfaces/customer-repo.interface';
import type { IProviderRepository } from '@core/repositories/interfaces/provider-repo.interface';
import { BlockGuard } from '@modules/auth/guards/block.guard';
import morgan from 'morgan';
import { ConfigService } from '@nestjs/config';
import { RedisIoAdapter } from '@configs/redis/redis-io-adaptor';
import passport from 'passport';
import { GlobalExceptionFilter } from '@core/exception-filters/global-exception.filter';
import { AUTH_COOKIE_MAX_AGE_MS, getAuthCookieOptions } from '@core/constants/auth-cookie.constant';

async function bootstrap() {
  if (process.argv.includes('seed:admin')) {
    const app = await NestFactory.createApplicationContext(SeedsModule, {
      logger: ['error', 'warn', 'log'],
    });

    try {
      const seedCommand = app.get(SeedCommand);
      await seedCommand.seedAdmin();
      console.log('✅ Seed command completed successfully');
    } catch (error) {
      console.error('❌ Seed command failed:', error);
      process.exit(1);
    } finally {
      await app.close();
      process.exit(0);
    }
  }

  const app = await NestFactory.create(AppModule);
  const configService = app.get(ConfigService);

  const loggerFactory = app.get<ILoggerFactory>(LOGGER_FACTORY);

  const redisIoAdapter = new RedisIoAdapter(loggerFactory, app, configService);
  await redisIoAdapter.connectToRedis();
  app.useWebSocketAdapter(redisIoAdapter);

  app.use(cookieParser());

  const ALLOWED_URLS: string[] = (process.env.ALLOWED_URLS || '').split(',').map((url) => url.trim());

  app.enableCors({
    origin: ALLOWED_URLS,
    methods: 'GET,HEAD,PUT,PATCH,POST,DELETE',
    credentials: true,
  });

  const redisClient = app.get(REDIS_CLIENT);
  const RedisStore = connectRedis(session);

  app.getHttpAdapter().getInstance().set('trust proxy', 1);

  app.use(
    session({
      store: new RedisStore({ client: redisClient }),
      secret: process.env.SESSION_SECRET || 'your-secret-key',
      resave: false,
      saveUninitialized: false,
      cookie: {
        ...getAuthCookieOptions(),
        maxAge: AUTH_COOKIE_MAX_AGE_MS,
      },
    }),
  );

  app.use(passport.initialize());
  app.use(passport.session());

  app.use(morgan('dev'));

  app.setGlobalPrefix('api');

  const customerRepository = app.get<ICustomerRepository>(CUSTOMER_REPOSITORY_INTERFACE_NAME);
  const providerRepository = app.get<IProviderRepository>(PROVIDER_REPOSITORY_INTERFACE_NAME);
  app.useGlobalGuards(new BlockGuard(loggerFactory, customerRepository, providerRepository));
  app.useGlobalFilters(new GlobalExceptionFilter(loggerFactory));

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      transformOptions: {
        exposeDefaultValues: true,
        enableImplicitConversion: true,
      },
    }),
  );

  await app.listen(process.env.PORT ?? 5000);
}

bootstrap().catch(console.error);
