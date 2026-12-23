import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

// Every function reads process.env inside its body, so tests and a changed .env behave.
// Exceptions that stay where they are: auth.guard.ts and main.ts (PORT, HOST) and storage.ts (DATA_DIR).

export function databaseUrl(): string | undefined {
  return process.env.DATABASE_URL;
}

export function databaseSchema(): string | undefined {
  return process.env.DATABASE_SCHEMA;
}

export function steamSecretKey(): string | undefined {
  return process.env.STEAM_SECRET_KEY;
}

export function steamApiKey(): string | undefined {
  return process.env.STEAM_API_KEY;
}

/** CS2 install folder, used by maps:setup to check the game version. */
export function cs2Dir(): string | undefined {
  return process.env.CS2_DIR;
}

/** Origin the browser uses. */
export function appOrigin(): string {
  return (process.env.APP_ORIGIN ?? 'http://localhost:4310').replace(/\/$/, '');
}

export function anthropicConfigured(): boolean {
  return !!(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN || fs.existsSync(path.join(os.homedir(), '.config', 'anthropic')));
}
