import { Controller, Get, Post, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { AuthService } from './auth.service';

@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Get('status')
  status() {
    return this.auth.status();
  }

  @Get('steam/login')
  login(@Res() res: Response) {
    res.redirect(302, this.auth.loginUrl());
  }

  @Get('steam/return')
  async return(@Req() req: Request, @Res() res: Response) {
    const ok = await this.auth.handleReturn(req.originalUrl).catch(() => false);
    res.redirect(302, ok ? '/' : '/?signin=failed');
  }

  @Post('steam/logout')
  async logout() {
    await this.auth.logout();
    return { ok: true };
  }
}
