import 'reflect-metadata';
import * as fs from 'fs';
import * as path from 'path';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';
import { useBodyParsers } from './body-parsers';

// Optional backend/.env (e.g. ANTHROPIC_API_KEY=...)
const envFile = path.resolve(__dirname, '..', '.env');
if (fs.existsSync(envFile)) process.loadEnvFile(envFile);

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { bodyParser: false });
  useBodyParsers(app);
  app.setGlobalPrefix('api');
  const port = parseInt(process.env.PORT ?? '3100', 10);
  const host = process.env.HOST ?? '127.0.0.1';
  const loopback = /^127\./.test(host) || host === '::1' || host === 'localhost';
  if (!loopback) console.warn(`HOST=${host} is not a loopback address. The stored Steam token is reachable from the network.`);
  await app.listen(port, host);
  console.log(`CS2 Coach backend listening on http://${host}:${port}`);
}
bootstrap();
