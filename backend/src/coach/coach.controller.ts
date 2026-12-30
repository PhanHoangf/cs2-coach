import { BadRequestException, Body, Controller, Get, Header, Param, Post, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { CoachService, ExchangeInfo } from './coach.service';
import { DemosService } from '../demos/demos.service';
import { ResolvePlayerPipe } from '../settings/resolve-player.pipe';
import { CoachChatDto } from './dto/coach-chat.dto';

/**
 * Sends one exchange as server-sent events: the text as it arrives, then exactly one `done` or
 * `error`. The stream is already open when the exchange fails, so the failure has to be an event.
 */
async function stream(
  res: Response,
  id: string,
  exchange: (onText: (delta: string) => void) => Promise<ExchangeInfo>,
) {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();
  const send = (obj: unknown) => res.write(`data: ${JSON.stringify(obj)}\n\n`);
  try {
    const info = await exchange((text) => send({ type: 'text', text }));
    send({ type: 'done', ...info });
  } catch (e) {
    const { message } = e as Error;
    console.error(`Coach request for ${id} failed: ${message}`);
    send({ type: 'error', message });
  }
  res.end();
}

@Controller()
export class CoachController {
  constructor(private readonly coach: CoachService, private readonly demos: DemosService) {}

  /** The digest can't be built for a player who isn't in the match, which is a normal case ("View as"). */
  private async requirePlayer(id: string, steamId: string) {
    if (!(await this.demos.match(id)).players.some((p) => p.steamId === steamId)) throw new BadRequestException('Player not in this match');
  }

  @Get('coach/status')
  status() {
    return { configured: this.coach.configured() };
  }

  @Get('demos/:id/coach')
  async get(@Param('id') id: string) {
    this.demos.meta(id);
    return await this.coach.view(id);
  }

  /** Full review prompt as plain text, for pasting into Claude.ai when there is no API key. */
  @Get('demos/:id/coach/prompt')
  @Header('Content-Type', 'text/plain; charset=utf-8')
  async prompt(@Param('id') id: string, @Query('steamId', ResolvePlayerPipe) steamId: string) {
    await this.requirePlayer(id, steamId);
    return this.coach.prompt(id, steamId);
  }

  @Post('demos/:id/coach/report')
  async report(@Param('id') id: string, @Body('steamId', ResolvePlayerPipe) steamId: string, @Res() res: Response) {
    await this.requirePlayer(id, steamId); // 404 if not ready
    await stream(res, id, (onText) => this.coach.report(id, steamId, onText));
  }

  @Post('demos/:id/coach/chat')
  async chat(@Param('id') id: string, @Body() body: CoachChatDto, @Res() res: Response) {
    await stream(res, id, (onText) => this.coach.chat(id, body.message.trim(), onText));
  }
}
