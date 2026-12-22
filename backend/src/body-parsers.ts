import type { NestExpressApplication } from '@nestjs/platform-express';

/**
 * Same parsers as Nest's default, but a body that is not JSON gets a fixed 400. The parser's own message quotes the
 * start of the body, which can be a match-history code (FR-23). Create the app with `bodyParser: false`.
 */
export function useBodyParsers(app: NestExpressApplication) {
  app.useBodyParser('json');
  app.use((err: any, _req: unknown, res: any, next: (e?: unknown) => void) => {
    if (err?.type !== 'entity.parse.failed') return next(err);
    res.status(400).json({ statusCode: 400, error: 'Bad Request', message: 'Request body is not valid JSON' });
  });
  app.useBodyParser('urlencoded', { extended: true });
}
