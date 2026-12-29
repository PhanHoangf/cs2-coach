import { TypeORMError } from 'typeorm';

/** A problem at startup. The message is safe to print by construction. */
export class StartupError extends Error {}

/** A database failure. Carries only the SQLSTATE or network code, never content. */
export class DbError extends Error {
  constructor(
    readonly code: string,
    what: string,
  ) {
    super(`Database error (${code}) while ${what}`);
  }
}

/** A value that doesn't have the expected shape. Carries the field name, never the value. */
export class ShapeError extends Error {
  constructor(readonly field: string) {
    super(`unexpected value in field ${field}`);
  }
}

/** A stored row that doesn't have the expected shape. */
export class UnreadableRowError extends Error {
  constructor(what: string) {
    super(
      `Could not read the stored ${what}. The database row is damaged. ` +
        'Restore it from a backup, or delete that row to go on without it.',
    );
  }
}

/** Reads only the code. Never copies message, detail, query or parameters. */
export function toDbError(e: any, what: string): DbError {
  const code = e?.driverError?.code ?? e?.code;
  return new DbError(typeof code === 'string' && code ? code : 'unknown', what);
}

/** True for TypeORM errors, SQLSTATE codes (5 characters) and network codes (ECONNRESET...). */
export function isDbFailure(e: any): boolean {
  if (e instanceof TypeORMError) return true;
  const code = e?.code;
  return typeof code === 'string' && (/^[0-9A-Z]{5}$/.test(code) || /^E[A-Z]+$/.test(code));
}
