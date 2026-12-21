import { parseEvents, parseGrenades, parseTicks } from '@laihoe/demoparser2';
import { MatchData, Side, UtilityType } from '../types';
import { ReplayBombEvent, ReplayEffect, ReplayGrenade, ReplayKill, ReplayPlayer, ReplayRound } from './replay.types';
import { sid } from '../parser/parse-demo';

/** Bump to invalidate cached replay files. */
export const REPLAY_VERSION = 1;
/** Ticks between frames. 4 ticks at 64 tick = 16 frames/s; the frontend interpolates between them. */
export const REPLAY_STEP = 4;
/** Seconds of freeze time shown before the round starts, and of aftermath after it ends. */
const LEAD_IN_S = 5;
const TAIL_S = 5;

type Row = Record<string, any>;

const PROJECTILES: Record<string, UtilityType> = {
  CSmokeGrenadeProjectile: 'smoke',
  CFlashbangProjectile: 'flash',
  CHEGrenadeProjectile: 'he',
  CMolotovProjectile: 'molotov',
  CDecoyProjectile: 'decoy',
};

function num(v: unknown, d = 0): number {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : d;
}

function sideOf(teamNum: unknown): Side | null {
  if (teamNum === 2 || teamNum === '2') return 'T';
  if (teamNum === 3 || teamNum === '3') return 'CT';
  return null;
}

/**
 * Builds a frame-by-frame replay of every round in one pass over the demo.
 * Positions are sampled every REPLAY_STEP ticks; events (kills, shots, grenades, bomb) keep their exact tick.
 */
export function buildReplays(buf: Buffer, match: MatchData): ReplayRound[] {
  const tr = match.tickRate;
  const rounds = match.rounds;

  // Frame window per round: a bit of freeze time before, a bit of aftermath after, never overlapping neighbours.
  const windows = rounds.map((r, i) => {
    const prevEnd = i > 0 ? rounds[i - 1].endTick : 0;
    const nextStart = i < rounds.length - 1 ? rounds[i + 1].startTick : Infinity;
    const first = Math.max(prevEnd + 1, r.startTick - LEAD_IN_S * tr, 1);
    const last = Math.min(r.endTick + TAIL_S * tr, nextStart - LEAD_IN_S * tr - 1);
    const frames: number[] = [];
    for (let t = first; t <= Math.max(first, last); t += REPLAY_STEP) frames.push(t);
    return { first, last: frames[frames.length - 1], frames };
  });

  // ---------- Player state per frame ----------
  const allTicks = windows.flatMap((w) => w.frames);
  const props = ['X', 'Y', 'yaw', 'health', 'armor_value', 'is_alive', 'team_num', 'active_weapon_name', 'balance'];
  const rows: Row[] = allTicks.length ? parseTicks(buf, props, allTicks) ?? [] : [];
  const byTick = new Map<number, Row[]>();
  for (const r of rows) {
    if (!sid(r.steamid) || !sideOf(r.team_num)) continue;
    let list = byTick.get(r.tick);
    if (!list) byTick.set(r.tick, (list = []));
    list.push(r);
  }

  // Who carries the bomb when each round starts (inventory is heavy, so only sample one tick per round).
  const firstTicks = windows.map((w) => w.first);
  const invRows: Row[] = firstTicks.length ? parseTicks(buf, ['inventory', 'team_num'], firstTicks) ?? [] : [];
  const carrierAt = new Map<number, string>();
  for (const r of invRows) {
    if (Array.isArray(r.inventory) && r.inventory.some((w: unknown) => /c4/i.test(String(w)))) carrierAt.set(r.tick, sid(r.steamid)!);
  }

  // ---------- Events ----------
  const evNames = [
    'weapon_fire', 'smokegrenade_detonate', 'smokegrenade_expired', 'inferno_startburn', 'inferno_expire',
    'flashbang_detonate', 'hegrenade_detonate', 'decoy_started', 'decoy_detonate',
    'bomb_pickup', 'bomb_dropped', 'bomb_planted', 'bomb_begindefuse', 'bomb_defused', 'bomb_exploded',
  ];
  const rawEvents: Row[] = parseEvents(buf, evNames, ['X', 'Y'], ['is_warmup_period']) ?? [];
  const ev: Record<string, Row[]> = {};
  for (const e of rawEvents) if (!e.is_warmup_period) (ev[e.event_name] ??= []).push(e);
  for (const k of Object.keys(ev)) ev[k].sort((a, b) => a.tick - b.tick);
  const get = (n: string) => ev[n] ?? [];

  // ---------- Grenade trajectories ----------
  // One entity id can be reused by later grenades, so split each id's rows wherever ticks jump.
  const grenadeRows: Row[] = (parseGrenades(buf) ?? []).filter((g: Row) => PROJECTILES[g.grenade_type] && g.x !== null);
  grenadeRows.sort((a, b) => a.grenade_entity_id - b.grenade_entity_id || a.tick - b.tick);
  const tracks: { type: UtilityType; thrower: string | null; pts: [number, number, number][] }[] = [];
  let cur: (typeof tracks)[number] | null = null;
  let curId = -1;
  let lastTick = -1;
  for (const g of grenadeRows) {
    if (!cur || g.grenade_entity_id !== curId || g.tick - lastTick > 16) {
      cur = { type: PROJECTILES[g.grenade_type], thrower: sid(g.steamid), pts: [] };
      tracks.push(cur);
      curId = g.grenade_entity_id;
    }
    lastTick = g.tick;
    cur.pts.push([g.tick, Math.round(num(g.x)), Math.round(num(g.y))]);
  }

  const names = new Map(match.players.map((p) => [p.steamId, p.name]));
  const teams = new Map(match.players.map((p) => [p.steamId, p.team]));

  return rounds.map((round, ri) => {
    const w = windows[ri];
    const inWindow = (t: number) => t >= w.first && t <= w.last;

    // Players in this round, in a stable order: by side, then name.
    const seen = new Map<string, Side>();
    for (const t of w.frames) for (const r of byTick.get(t) ?? []) if (!seen.has(sid(r.steamid)!)) seen.set(sid(r.steamid)!, sideOf(r.team_num)!);
    for (const p of round.players) seen.set(p.steamId, p.side); // side at freeze end wins
    const ids = [...seen.keys()].sort((a, b) => seen.get(a)!.localeCompare(seen.get(b)!) || (names.get(a) ?? '').localeCompare(names.get(b) ?? ''));
    const index = new Map(ids.map((id, i) => [id, i]));

    const weapons: string[] = [];
    const weaponIdx = new Map<string, number>();
    const wIdx = (w: unknown) => {
      const s = String(w ?? '');
      let i = weaponIdx.get(s);
      if (i === undefined) { i = weapons.length; weapons.push(s); weaponIdx.set(s, i); }
      return i;
    };

    const n = w.frames.length;
    const players: ReplayPlayer[] = ids.map((id) => ({
      steamId: id,
      name: names.get(id) ?? '?',
      side: seen.get(id)!,
      team: teams.get(id) ?? null,
      x: new Array(n).fill(null),
      y: new Array(n).fill(null),
      yaw: new Array(n).fill(0),
      hp: new Array(n).fill(0),
      armor: new Array(n).fill(0),
      money: new Array(n).fill(0),
      weapon: new Array(n).fill(-1),
    }));
    w.frames.forEach((t, f) => {
      for (const r of byTick.get(t) ?? []) {
        const p = players[index.get(sid(r.steamid)!) ?? -1];
        if (!p) continue;
        const alive = !!r.is_alive && num(r.health) > 0;
        p.x[f] = Math.round(num(r.X));
        p.y[f] = Math.round(num(r.Y));
        p.yaw[f] = Math.round(num(r.yaw));
        p.hp[f] = alive ? num(r.health) : 0;
        p.armor[f] = num(r.armor_value);
        p.money[f] = num(r.balance);
        p.weapon[f] = alive ? wIdx(r.active_weapon_name) : -1;
      }
    });

    const kills: ReplayKill[] = match.kills
      .filter((k) => k.round === round.number && inWindow(k.tick))
      .map((k) => ({
        tick: k.tick,
        attacker: k.attacker,
        victim: k.victim,
        assister: k.assister,
        weapon: k.weapon,
        headshot: k.headshot,
        wallbang: k.wallbang,
        throughSmoke: k.throughSmoke,
        noscope: k.noscope,
        attackerBlind: k.attackerBlind,
      }));

    const shots: [number, number][] = [];
    for (const e of get('weapon_fire')) {
      if (!inWindow(e.tick) || /grenade|flashbang|molotov|incgrenade|decoy|c4|knife|bayonet/i.test(String(e.weapon))) continue;
      const i = index.get(sid(e.user_steamid) ?? '');
      if (i !== undefined) shots.push([e.tick, i]);
    }

    const hurts: [number, number, number][] = match.hurts
      .filter((h) => inWindow(h.tick) && index.has(h.victim))
      .map((h) => [h.tick, index.get(h.victim)!, h.damage]);
    const blinds: [number, number, number][] = match.blinds
      .filter((b) => inWindow(b.tick) && index.has(b.victim) && b.duration > 0.3)
      .map((b) => [b.tick, index.get(b.victim)!, Math.round(b.duration * tr)]);

    // Grenade flights: keep the part of the track where it is still moving (smokes and decoys sit on the ground for a while).
    const grenades: ReplayGrenade[] = [];
    for (const t of tracks) {
      const start = t.pts[0][0];
      if (!inWindow(start)) continue;
      let lastMove = t.pts.length - 1;
      while (lastMove > 0 && t.pts[lastMove][1] === t.pts[lastMove - 1][1] && t.pts[lastMove][2] === t.pts[lastMove - 1][2]) lastMove--;
      const pts = t.pts.slice(0, lastMove + 1).filter((p, i, a) => i === 0 || i === a.length - 1 || (p[0] - start) % 2 === 0);
      grenades.push({ type: t.type, thrower: t.thrower ? index.get(t.thrower) ?? -1 : -1, path: pts.flat() });
    }

    // Lingering effects: smoke clouds and fires, plus short bursts for flashes and HEs.
    const effects: ReplayEffect[] = [];
    const pairUp = (startEv: string, endEv: string, type: UtilityType, fallbackS: number) => {
      const ends = get(endEv);
      for (const s of get(startEv)) {
        if (!inWindow(s.tick)) continue;
        const end = ends.find((e) => e.entityid === s.entityid && e.tick >= s.tick);
        effects.push({
          type,
          start: s.tick,
          end: Math.min(end ? end.tick : s.tick + fallbackS * tr, s.tick + 30 * tr),
          x: Math.round(num(s.x)),
          y: Math.round(num(s.y)),
          thrower: index.get(sid(s.user_steamid) ?? '') ?? -1,
        });
      }
    };
    pairUp('smokegrenade_detonate', 'smokegrenade_expired', 'smoke', 20);
    pairUp('inferno_startburn', 'inferno_expire', 'molotov', 7);
    pairUp('decoy_started', 'decoy_detonate', 'decoy', 15);
    for (const [name, type] of [['flashbang_detonate', 'flash'], ['hegrenade_detonate', 'he']] as const) {
      for (const e of get(name)) {
        if (!inWindow(e.tick)) continue;
        effects.push({ type, start: e.tick, end: e.tick + Math.round(tr * 0.5), x: Math.round(num(e.x)), y: Math.round(num(e.y)), thrower: index.get(sid(e.user_steamid) ?? '') ?? -1 });
      }
    }

    // Bomb timeline: who holds it, where it lies, plant / defuse / explode.
    const bomb: ReplayBombEvent[] = [];
    const carrier = carrierAt.get(w.first);
    if (carrier && index.has(carrier)) bomb.push({ tick: w.first, kind: 'carried', player: index.get(carrier)! });
    const bombKinds: [string, ReplayBombEvent['kind']][] = [
      ['bomb_pickup', 'carried'], ['bomb_dropped', 'dropped'], ['bomb_planted', 'planted'],
      ['bomb_begindefuse', 'defusing'], ['bomb_defused', 'defused'], ['bomb_exploded', 'exploded'],
    ];
    for (const [name, kind] of bombKinds) {
      for (const e of get(name)) {
        if (!inWindow(e.tick)) continue;
        const who = index.get(sid(e.user_steamid) ?? '');
        bomb.push({
          tick: e.tick,
          kind,
          player: who ?? -1,
          x: Math.round(num(e.user_X)),
          y: Math.round(num(e.user_Y)),
          ...(kind === 'defusing' ? { kit: !!e.haskit } : {}),
        });
      }
    }
    bomb.sort((a, b) => a.tick - b.tick);

    return {
      version: REPLAY_VERSION,
      round: round.number,
      tickRate: tr,
      step: REPLAY_STEP,
      firstTick: w.first,
      lastTick: w.last,
      freezeEndTick: round.startTick,
      endTick: round.endTick,
      winnerSide: round.winnerSide,
      reason: round.reason,
      scoreA: round.scoreA,
      scoreB: round.scoreB,
      weapons,
      players,
      kills,
      shots,
      hurts,
      blinds,
      grenades,
      effects: effects.sort((a, b) => a.start - b.start),
      bomb,
    };
  });
}
