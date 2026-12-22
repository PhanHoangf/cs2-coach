import { BadRequestException, Body, Controller, Get, Header, Param, Post, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { CoachService, StreamSink } from './coach.service';
import { DemosService } from '../demos/demos.service';
import { SettingsService } from '../settings/settings.service';

function sse(res: Response): StreamSink {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();
  const send = (obj: unknown) => res.write(`data: ${JSON.stringify(obj)}\n\n`);
  return {
    text: (text) => send({ type: 'text', text }),
    done: (info) => {
      send({ type: 'done', ...info });
      res.end();
    },
    error: (message) => {
      send({ type: 'error', message });
      res.end();
    },
  };
}

@Controller()
export class CoachController {
  constructor(private readonly coach: CoachService, private readonly demos: DemosService, private readonly settings: SettingsService) {}

  /** The digest can't be built for a player who isn't in the match, which is a normal case ("View as"). */
  private requirePlayer(id: string, steamId: string) {
    if (!this.demos.match(id).players.some((p) => p.steamId === steamId)) throw new BadRequestException('Player not in this match');
  }

  @Get('coach/status')
  status() {
    return { configured: this.coach.configured() };
  }

  @Get('demos/:id/coach')
  get(@Param('id') id: string) {
    this.demos.meta(id);
    return this.coach.view(id);
  }

  /** Full review prompt as plain text, for pasting into Claude.ai when there is no API key. */
  @Get('demos/:id/coach/prompt')
  @Header('Content-Type', 'text/plain; charset=utf-8')
  prompt(@Param('id') id: string, @Query('steamId') steamId?: string) {
    const sid = steamId || this.settings.get().steamId;
    if (!sid) throw new BadRequestException('Pick your player first');
    this.requirePlayer(id, sid);
    return this.coach.prompt(id, sid);
  }

  @Post('demos/:id/coach/report')
  async report(@Param('id') id: string, @Body() body: { steamId?: string }, @Res() res: Response) {
    const steamId = body?.steamId || this.settings.get().steamId;
    if (!steamId) throw new BadRequestException('Pick your player first');
    this.requirePlayer(id, steamId); // 404 if not ready
    await this.coach.report(id, steamId, sse(res));
  }

  @Post('demos/:id/coach/chat')
  async chat(@Param('id') id: string, @Body() body: { message?: string }, @Res() res: Response) {
    const message = body?.message?.trim();
    if (!message) throw new BadRequestException('Empty message');
    await this.coach.chat(id, message, sse(res));
  }
}
