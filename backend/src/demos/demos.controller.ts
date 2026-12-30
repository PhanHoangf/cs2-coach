import { GAME_RULES } from '../analysis/game-rules';
import * as fs from 'fs';
import { BadRequestException, Controller, Delete, Get, Header, Injectable, NotFoundException, Param, ParseIntPipe, PipeTransform, Post, Query, StreamableFile, UploadedFiles, UseInterceptors } from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import { diskStorage } from 'multer';
import { DIRS } from '../common/storage';
import { loadWalls } from '../maps/map-walls';
import { radarPath, radarView } from '../maps/radar';
import { DemoMeta, DemosService } from './demos.service';
import { analyzeDeaths } from '../analysis/death-analyzer';
import { playerStats, summarizeDeaths, tally } from '../analysis/aggregate';
import { hasAimData, matchAim } from '../analysis/aim';
import { finalScore } from '../analysis/match-facts';
import { playerPositions } from '../analysis/positions';
import { PlayerReport, playerReport, pooledReport } from '../analysis/player-report';
import { POSITION_STEP_SEC } from '../parser/constants';
import { InsightsResponse, MatchData, PositionsResponse, ReplayResponse } from '../types';
import { ResolvePlayerPipe } from '../settings/resolve-player.pipe';

/** A demo id is the first 16 hex characters of the file's SHA-1. */
@Injectable()
export class DemoIdPipe implements PipeTransform<string, string> {
  transform(id: string): string {
    if (!/^[0-9a-f]{16}$/.test(id)) throw new NotFoundException('Demo not found');
    return id;
  }
}

@Controller()
export class DemosController {
  constructor(private readonly demos: DemosService) {}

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
  remove(@Param('id', DemoIdPipe) id: string) {
    this.demos.remove(id);
    return { ok: true };
  }

  /** Match overview: rounds, players, scoreboard. Excludes per-kill snapshots to stay small. */
  @Get('demos/:id')
  async get(@Param('id', DemoIdPipe) id: string) {
    const meta = this.demos.meta(id);
    if (meta.status !== 'ready') return { meta };
    const m = await this.demos.match(id);
    return {
      meta,
      rules: GAME_RULES,
      map: m.map,
      tickRate: m.tickRate,
      players: m.players,
      rounds: m.rounds.map(({ players, ...r }) => ({ ...r, players })),
      stats: playerStats(m),
      kills: m.kills.map(({ snapshot, ...k }) => k),
      walkable: m.walkable,
      bounds: m.bounds,
      walls: m.map ? loadWalls(DIRS.maps, m.map, id, m.walkable) : null,
      radar: m.map ? radarView(DIRS.maps, m.map) : null,
    };
  }

  /** The radar image of a map (`?level=lower` for the lower level), from the images that `maps:setup` installed. */
  @Get('maps/:map/radar')
  @Header('Cache-Control', 'private, max-age=3600')
  radar(@Param('map') map: string, @Query('level') level?: string) {
    const file = radarPath(DIRS.maps, map, level === 'lower');
    if (!file || !fs.existsSync(file)) throw new NotFoundException('No radar image for this map');
    return new StreamableFile(fs.readFileSync(file), { type: 'image/png' });
  }

  @Get('demos/:id/deaths')
  async deaths(@Param('id', DemoIdPipe) id: string, @Query('steamId', ResolvePlayerPipe) sid: string) {
    const m = await this.demos.match(id);
    const deaths = analyzeDeaths(m, sid);
    return { steamId: sid, deaths, summary: summarizeDeaths(deaths), rules: GAME_RULES };
  }

  /** Where the player was while alive, one position per second. */
  @Get('demos/:id/positions')
  async positions(
    @Param('id', DemoIdPipe) id: string,
    @Query('steamId', ResolvePlayerPipe) sid: string,
  ): Promise<PositionsResponse> {
    const m = await this.demos.match(id);
    return { steamId: sid, positions: playerPositions(m, sid, await this.demos.tracks(id, { player: sid })) };
  }

  /** What moves in one round: how every player walked and looked, and where grenades went off. */
  @Get('demos/:id/replay')
  async replay(
    @Param('id', DemoIdPipe) id: string,
    @Query('round', ParseIntPipe) round: number,
  ): Promise<ReplayResponse> {
    const m = await this.demos.match(id);
    if (!m.rounds.some((r) => r.number === round)) throw new NotFoundException('Round not found');
    const tracks = await this.demos.tracks(id, { round });
    return {
      round,
      stepSec: POSITION_STEP_SEC,
      tracks: tracks.map(({ round, ...track }) => track),
      detonations: m.detonations.filter((d) => d.round === round),
    };
  }

  /** Aim and mechanics for every player of one demo, plus the match-wide figures. */
  @Get('demos/:id/aim')
  async aim(@Param('id', DemoIdPipe) id: string, @Query('steamId', ResolvePlayerPipe) sid: string) {
    return matchAim(await this.demos.match(id), sid);
  }

  /** Death patterns across every parsed demo you appear in. */
  @Get('insights')
  async insights(@Query('steamId', ResolvePlayerPipe) sid: string): Promise<InsightsResponse> {
    const reports: PlayerReport[] = [];
    const perDemo: InsightsResponse['demos'] = [];
    const reanalysing: InsightsResponse['reanalysing'] = [];
    const noMapData: InsightsResponse['noMapData'] = [];
    for (const id of this.demos.readyIds()) {
      let m: MatchData;
      let meta: DemoMeta;
      try {
        m = await this.demos.match(id);
        meta = this.demos.meta(id);
      } catch (e) {
        if (this.demos.readyIds().includes(id)) throw e;
        continue; // deleted or queued again since the list was taken
      }
      if (!m.players.some((p) => p.steamId === sid)) continue;
      if (!hasAimData(m)) {
        reanalysing.push({ id, map: m.map ?? null });
        continue;
      }
      const report = playerReport(m, sid);
      reports.push(report);
      const mapData = m.geometryId !== null;
      if (!mapData) noMapData.push({ id, map: m.map ?? null });
      perDemo.push({
        mapData,
        id, map: m.map, playedAt: meta.playedAt ?? meta.uploadedAt, score: finalScore(m, sid),
        ...tally(m, [report.stats!]), lobby: report.lobby,
        adr: report.stats!.adr, summary: report.summary, aim: report.aim!.overall,
        clutches: report.stats!.clutches, places: report.stats!.places, rounds: report.stats!.rounds,
      });
    }
    for (const meta of this.demos.list()) {
      if ((meta.status === 'queued' || meta.status === 'parsing') && (meta.teamA?.includes(sid) || meta.teamB?.includes(sid))) {
        reanalysing.push({ id: meta.id, map: meta.map ?? null });
      }
    }
    return { steamId: sid, rules: GAME_RULES, demos: perDemo, ...pooledReport(reports), reanalysing, noMapData };
  }
}
