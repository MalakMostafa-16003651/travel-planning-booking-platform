import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { config as loadEnvironment } from 'dotenv';
import { resolve } from 'node:path';
import { configureApplication } from './configure-application';

async function bootstrap(): Promise<void> {
  // Feature modules and schema defaults read the platform currency at import time.
  // Load the same root file as ConfigModule first; hosting-provided values retain priority.
  loadEnvironment({ path: resolve(process.cwd(), '../.env'), override: false, quiet: true });
  const { AppModule } = await import('./app.module');
  // rawBody: the Stripe webhook (PAY-01) verifies its signature against the exact request bytes.
  const app = await NestFactory.create(AppModule, { rawBody: true });
  try {
    configureApplication(app);
    app.enableShutdownHooks();
    const config = app.get(ConfigService);
    const port = config.getOrThrow<number>('PORT');
    const host = config.get<string>('BACKEND_HOST');
    if (host) await app.listen(port, host);
    else await app.listen(port);
    Logger.log(`API ready at http://localhost:${port}/api/docs`, 'Bootstrap');
  } catch (error) {
    await app.close();
    throw error;
  }
}

void bootstrap().catch(() => {
  Logger.error('Backend startup failed. Check environment configuration and database connectivity.', 'Bootstrap');
  process.exitCode = 1;
});
