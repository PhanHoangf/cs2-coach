import { CanActivate, ExecutionContext, ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import type { Request } from 'express';
import { appOrigin } from './auth.service';
import { SteamStore } from '../state/steam-store';

/** Blocks DNS rebinding (unknown Host) and cross-site writes (foreign Origin). */
export function isRequestAllowed(req: { host?: string; origin?: string; method: string }, cfg: { port: number; appOrigin: string }): boolean {
  const own = [`localhost:${cfg.port}`, `127.0.0.1:${cfg.port}`];
  if (!req.host || ![...own, new URL(cfg.appOrigin).host].includes(req.host)) return false;
  if (req.method === 'GET' || req.method === 'HEAD' || !req.origin) return true;
  return [cfg.appOrigin, ...own.map((h) => `http://${h}`)].includes(req.origin);
}

/** Global guard: everything except /api/auth/* needs a signed-in Steam account. */
@Injectable()
export class SteamAuthGuard implements CanActivate {
  constructor(private readonly store: SteamStore) {}

  canActivate(ctx: ExecutionContext): boolean {
    const req = ctx.switchToHttp().getRequest<Request>();
    const { host, origin } = req.headers;
    const port = parseInt(process.env.PORT ?? '3100', 10);
    if (!isRequestAllowed({ host, origin, method: req.method }, { port, appOrigin: appOrigin() })) throw new ForbiddenException('Request blocked');
    if (req.path.startsWith('/api/auth/')) return true;
    if (!this.store.get().identity) throw new UnauthorizedException('Sign in with Steam first');
    return true;
  }
}
