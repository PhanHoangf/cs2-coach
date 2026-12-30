import 'reflect-metadata';
import * as fs from 'fs';
import * as path from 'path';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';
import { useBodyParsers } from './common/body-parsers';
import { DbError, StartupError, UnreadableRowError } from './db/errors';
import { SecretKeyError } from './steam/state/secret-crypto';
import { UnreadableFileError } from './common/storage';

// Optional backend/.env (e.g. ANTHROPIC_API_KEY=...)
const envFile = path.resolve(__dirname, '..', '.env');
if (fs.existsSync(envFile)) process.loadEnvFile(envFile);

/** Prints only what is safe to show: our own messages, or the error's name and code. */
function printStartupError(e: any) {
  if (
    e instanceof StartupError ||
    e instanceof UnreadableFileError ||
    e instanceof UnreadableRowError ||
    e instanceof SecretKeyError ||
    e instanceof DbError
  ) {
    console.error(e.message);
  } else {
    console.error(`Startup failed (${e?.name ?? 'Error'}${e?.code ? ' ' + e.code : ''})`);
  }
}

async function bootstrap() {
  let app: NestExpressApplication;
  try {
    app = await NestFactory.create<NestExpressApplication>(AppModule, {
      bodyParser: false,
      abortOnError: false,
    });
  } catch (e) {
    printStartupError(e);
    process.exit(1);
  }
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
