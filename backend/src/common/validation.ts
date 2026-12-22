import { BadRequestException, ValidationPipe } from '@nestjs/common';
import type { ValidationError } from '@nestjs/common';

function firstMessage(errors: ValidationError[]): string | undefined {
  for (const e of errors) {
    const own = e.constraints ? Object.values(e.constraints)[0] : undefined;
    if (own) return own;
    const child = e.children ? firstMessage(e.children) : undefined;
    if (child) return child;
  }
  return undefined;
}

/** Same 400 body as BadRequestException('<message>'). Never repeats the submitted value. */
export function createValidationPipe(): ValidationPipe {
  return new ValidationPipe({
    transform: false,
    whitelist: false,
    validationError: { target: false, value: false },
    exceptionFactory: (errors) => new BadRequestException(firstMessage(errors) ?? 'Invalid request'),
  });
}
