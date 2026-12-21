import { BadRequestException, Controller, Delete, Get, Param, ParseIntPipe, Post, Query, UploadedFiles, UseInterceptors } from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import { diskStorage } from 'multer';
import { DIRS } from '../storage';
import { DemosService } from './demos.service';
import { analyzeDeaths } from '../analysis/death-analyzer';
import { playerStats, summarizeDeaths } from '../analysis/aggregate';
import { SettingsService } from '../settings/settings.service';

@Controller()
export class DemosController {
  constructor(private readonly demos: DemosService, private readonly settings: SettingsService) {}

  @Get('demos')
  list() {
    return this.demos.list();
  }

  @Post('demos')
  @UseInterceptors(
    FilesInterceptor('files', 20, {
      storage: diskStorage({ destination: DIRS.tmp }),
      limits: { fileSize: 2 * 1024 ** 3 },
      fileFilter: (_req, file, cb) => cb(null, /\.dem( \d+)?$/i.test(file.originalname)),
    }),
  )
  async upload(@UploadedFiles() files: Express.Multer.File[]) {
    if (!files?.length) throw new BadRequestException('Send one or more .dem files in the "files" field');
    const out = [];
    for (const f of files) out.push(await this.demos.add(f.path, f.originalname));
    return out;
  }

  @Delete('demos/:id')
  remove(@Param('id') id: string) {
    this.demos.remove(id);
    return { ok: true };
  }

  /** Match overview: rounds, players, scoreboard. Excludes per-kill snapshots to stay small. */
  @Get('demos/:id')
  get(@Param('id') id: string) {
    const meta = this.demos.meta(id);
    if (meta.status !== 'ready') return { meta };
    const m = this.demos.match(id);
    return {
      meta,
      map: m.map,
      players: m.players,
      rounds: m.rounds.map(({ players, ...r }) => ({ ...r, players })),
      stats: playerStats(m),
      kills: m.kills.map(({ snapshot, ...k }) => k),
      walkable: m.walkable,
      bounds: m.bounds,
    };
  }

  /** 2D replay data for one round: positions every few ticks plus kills, shots, grenades and bomb events. */
  @Get('demos/:id/replay/:round')
  replay(@Param('id') id: string, @Param('round', ParseIntPipe) round: number) {
    return this.demos.replay(id, round);
  }

  @Get('demos/:id/deaths')
  deaths(@Param('id') id: string, @Query('steamId') steamId?: string) {
    const sid = steamId || this.settings.get().steamId;
    if (!sid) throw new BadRequestException('Pick your player first');
    const m = this.demos.match(id);
    const deaths = analyzeDeaths(m, sid);
    return { steamId: sid, deaths, summary: summarizeDeaths(deaths) };
  }

  /** Death patterns across every parsed demo you appear in. */
  @Get('insights')
  insights(@Query('steamId') steamId?: string) {
    const sid = steamId || this.settings.get().steamId;
    if (!sid) throw new BadRequestException('Pick your player first');
    const all = [];
    const perDemo = [];
    for (const id of this.demos.readyIds()) {
      const m = this.demos.match(id);
      if (!m.players.some((p) => p.steamId === sid)) continue;
      const d = analyzeDeaths(m, sid);
      all.push(...d);
      const me = playerStats(m).find((p) => p.steamId === sid);
      perDemo.push({ id, map: m.map, deaths: d.length, kills: me?.kills ?? 0, adr: me?.adr ?? 0, summary: summarizeDeaths(d) });
    }
    return { steamId: sid, demos: perDemo, summary: summarizeDeaths(all) };
  }
}
