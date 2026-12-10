import 'reflect-metadata';
import * as fs from 'fs';
import * as path from 'path';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';

// Optional backend/.env (e.g. ANTHROPIC_API_KEY=...)
const envFile = path.resolve(__dirname, '..', '.env');
if (fs.existsSync(envFile)) process.loadEnvFile(envFile);

async function bootstrap() {
  const app = await NestFactory.create(AppModule, { bodyParser: true });
  app.setGlobalPrefix('api');
  const port = parseInt(process.env.PORT ?? '3100', 10);
  await app.listen(port);
  console.log(`CS2 Coach backend listening on http://localhost:${port}`);
}
bootstrap();
