import { ArgumentsHost, Catch } from '@nestjs/common';
import { BaseExceptionFilter } from '@nestjs/core';
import type { Response } from 'express';
import { DbError, UnreadableRowError } from '../db/errors';
import { SecretKeyError } from '../steam/state/secret-crypto';
import { UnreadableFileError } from './storage';

/**
 * Everything goes to Nest's default handling, so statuses and bodies stay as they are. The four
 * storage error types have safe messages by construction, so they are logged without a stack.
 */
@Catch()
export class AppExceptionFilter extends BaseExceptionFilter {
  catch(e: unknown, host: ArgumentsHost): void {
    if (
      e instanceof DbError ||
      e instanceof UnreadableRowError ||
      e instanceof UnreadableFileError ||
      e instanceof SecretKeyError
    ) {
      const res = host.switchToHttp().getResponse<Response>();
      if (res.headersSent) res.end();
      else res.status(500).json({ statusCode: 500, message: 'Internal server error' });
      console.error(`${e.constructor.name}: ${e.message}`);
      return;
    }
    super.catch(e, host);
  }
}
