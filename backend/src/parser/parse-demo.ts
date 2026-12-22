import { parseEvents, parseHeader, parseTicks } from '@laihoe/demoparser2';
import {
  Blind,
  Hurt,
  Kill,
  MatchData,
  PlayerInfo,
  PlayerRoundState,
  PlayerSnapshot,
  Round,
  Side,
  UtilityEvent,
  UtilityType,
} from '../types';

export const MATCH_DATA_VERSION = 2;
const TICK_RATE = 64;
/** A demo starts with a 16-byte header. The native parser aborts the whole process on anything shorter. */
const MIN_DEMO_BYTES = 16;

export type Row = Record<string, any>;

/** Normalizes a steamid from the parser (string / number / bigint / "0") to a string or null. */
export function sid(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  const s = String(v);
  return s === '0' || s === '' ? null : s;
}

function sideFromTeamNum(n: unknown): Side | null {
  if (n === 2 || n === '2') return 'T';
  if (n === 3 || n === '3') return 'CT';
  return null;
}

/** The rank type (11 Premier, 12 Competitive, 7 Wingman) all players in the rows share, or null if missing or mixed. */
export function sharedRankType(rows: Row[]): number | null {
  const seen = new Set<number>();
  for (const r of rows) {
    if (!sid(r.steamid) || !sideFromTeamNum(r.team_num)) continue;
    const v = r.comp_rank_type;
    if (typeof v === 'number' && Number.isFinite(v) && v > 0) seen.add(v);
  }
  return seen.size === 1 ? [...seen][0] : null;
}

function winnerSide(v: unknown): Side | null {
  if (v === 2 || v === '2') return 'T';
  if (v === 3 || v === '3') return 'CT';
  if (typeof v === 'string') {
    const s = v.toUpperCase();
    if (s.includes('CT')) return 'CT';
    if (s === 'T' || s.startsWith('T_') || s.includes('TERRORIST')) return 'T';
  }
  return null;
}

const REASONS: Record<number, string> = {
  1: 'bomb_exploded',
  7: 'bomb_defused',
  8: 't_eliminated',
  9: 'ct_eliminated',
  10: 'draw',
  12: 'time_ran_out',
  17: 'surrender',
  18: 'surrender',
};
function reasonName(v: unknown): string {
  if (typeof v === 'number') return REASONS[v] ?? `reason_${v}`;
  return v ? String(v) : 'unknown';
}

const GRENADES: Record<string, UtilityType> = {
  weapon_smokegrenade: 'smoke',
  smokegrenade: 'smoke',
  weapon_flashbang: 'flash',
  flashbang: 'flash',
  weapon_hegrenade: 'he',
  hegrenade: 'he',
  weapon_molotov: 'molotov',
  molotov: 'molotov',
  weapon_incgrenade: 'molotov',
  incgrenade: 'molotov',
  weapon_decoy: 'decoy',
  decoy: 'decoy',
};

// Inventory uses display names, e.g. "Smoke Grenade", "High Explosive Grenade", "Incendiary Grenade".
const GRENADE_INVENTORY = /smoke|flash|explosive|hegrenade|molotov|incendiary|incgrenade|decoy/i;
/** Ticks between the two samples used to estimate speed (the parser doesn't expose velocity props). */
const SPEED_DT = 8;

function num(v: unknown, d = 0): number {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : d;
}

function cleanWeapon(w: unknown): string {
  return String(w ?? '').replace(/^weapon_/, '') || 'unknown';
}

export function parseDemo(buf: Buffer, demoId: string): MatchData {
  if (buf.length < MIN_DEMO_BYTES) throw new Error('File is too small to be a CS2 demo');
  const header = parseHeader(buf) ?? {};
  const map: string = header.map_name ?? 'unknown';

  // ---------- Events ----------
  const eventNames = [
    'round_start',
    'round_freeze_end',
    'round_end',
    'player_death',
    'player_hurt',
    'player_blind',
    'bomb_planted',
    'bomb_defused',
    'bomb_exploded',
    'weapon_fire',
  ];
  const rawEvents: Row[] = parseEvents(buf, eventNames, ['last_place_name', 'team_num', 'X', 'Y'], ['is_warmup_period', 'total_rounds_played']) ?? [];
  const ev: Record<string, Row[]> = {};
  for (const e of rawEvents) (ev[e.event_name] ??= []).push(e);
  for (const k of Object.keys(ev)) ev[k].sort((a, b) => a.tick - b.tick);
  const get = (n: string) => ev[n] ?? [];

  // ---------- Rounds ----------
  const roundEnds = get('round_end').filter((e) => !e.is_warmup_period && winnerSide(e.winner) !== null);
  // Drop duplicates (same total_rounds_played) keeping the last one.
  const dedup: Row[] = [];
  for (const e of roundEnds) {
    const prev = dedup[dedup.length - 1];
    if (prev && e.total_rounds_played !== undefined && prev.total_rounds_played === e.total_rounds_played && e.tick - prev.tick < TICK_RATE * 5) {
      dedup[dedup.length - 1] = e;
    } else dedup.push(e);
  }
  const freezeEnds = get('round_freeze_end').map((e) => e.tick as number);
  const roundStarts = get('round_start').map((e) => e.tick as number);

  const roundSkeleton = dedup.map((e, i) => {
    const prevEnd = i === 0 ? -Infinity : dedup[i - 1].tick;
    const fe = freezeEnds.filter((t) => t > prevEnd && t < e.tick).pop();
    const rs = roundStarts.filter((t) => t > prevEnd && t < e.tick).pop();
    const startTick = fe ?? rs ?? (Number.isFinite(prevEnd) ? prevEnd : Math.max(0, e.tick - TICK_RATE * 115));
    return { startTick, endTick: e.tick as number, winner: winnerSide(e.winner), reason: reasonName(e.reason) };
  });

  const roundOf = (tick: number): number | null => {
    let idx = -1;
    for (let i = 0; i < roundSkeleton.length; i++) {
      if (roundSkeleton[i].startTick - TICK_RATE * 20 <= tick) idx = i; // allow freeze-time events (e.g. hurt by fall)
      else break;
    }
    if (idx < 0) return null;
    if (idx === roundSkeleton.length - 1 && tick > roundSkeleton[idx].endTick + TICK_RATE * 10) return null;
    return idx + 1;
  };

  // ---------- Tick sampling ----------
  const deaths = get('player_death').filter((e) => !e.is_warmup_period && sid(e.user_steamid) && roundOf(e.tick) !== null);
  const preDeathTicks = deaths.map((d) => Math.max(1, d.tick - 2));
  const speedTicks = preDeathTicks.map((t) => Math.max(1, t - SPEED_DT));
  const startTicks = roundSkeleton.map((r) => r.startTick + 1);
  const wantedTicks = Array.from(new Set([...preDeathTicks, ...speedTicks, ...startTicks])).sort((a, b) => a - b);

  const props = [
    'X', 'Y', 'Z', 'yaw', 'health', 'is_alive', 'team_num', 'last_place_name',
    'flash_duration', 'active_weapon_name',
    'current_equip_value', 'balance', 'inventory', 'comp_rank_type',
  ];
  const tickRows: Row[] = wantedTicks.length ? parseTicks(buf, props, wantedTicks) ?? [] : [];
  const byTick = new Map<number, Row[]>();
  for (const r of tickRows) {
    if (!sid(r.steamid) || !sideFromTeamNum(r.team_num)) continue;
    const list = byTick.get(r.tick) ?? [];
    list.push(r);
    byTick.set(r.tick, list);
  }
  const rowsAt = (t: number) => byTick.get(t) ?? [];

  // ---------- Players / teams ----------
  const names = new Map<string, string>();
  for (const r of tickRows) if (sid(r.steamid)) names.set(sid(r.steamid)!, r.name ?? names.get(sid(r.steamid)!) ?? '?');

  const teamOf = new Map<string, 'A' | 'B'>();
  // Team A = whoever was CT in the earliest round they appear in, adjusted for halftime swaps.
  const sideIn = (round: number, side: Side): Side => {
    // MR12 regulation: halves of 12. Overtime (MR3): halves of 3, starting at round 25.
    let swapped: boolean;
    if (round <= 12) swapped = false;
    else if (round <= 24) swapped = true;
    else {
      const ot = Math.floor((round - 25) / 3); // half index within overtime
      swapped = ot % 2 === 0; // first OT half: sides as in second half (swapped)
    }
    return swapped ? (side === 'CT' ? 'T' : 'CT') : side;
  };
  roundSkeleton.forEach((r, i) => {
    for (const row of rowsAt(r.startTick + 1)) {
      const s = sid(row.steamid)!;
      if (teamOf.has(s)) continue;
      const side = sideFromTeamNum(row.team_num)!;
      const originalSide = sideIn(i + 1, side); // side they would have had in round 1
      teamOf.set(s, originalSide === 'CT' ? 'A' : 'B');
    }
  });

  const sideOfPlayer = new Map<string, Side>(); // updated per round
  const rounds: Round[] = [];
  let scoreA = 0;
  let scoreB = 0;
  roundSkeleton.forEach((r, i) => {
    const players: PlayerRoundState[] = rowsAt(r.startTick + 1).map((row) => ({
      steamId: sid(row.steamid)!,
      side: sideFromTeamNum(row.team_num)!,
      equipValue: num(row.current_equip_value),
      balance: num(row.balance),
    }));
    let winnerTeam: 'A' | 'B' | null = null;
    if (r.winner) {
      const p = players.find((pl) => pl.side === r.winner && teamOf.has(pl.steamId));
      winnerTeam = p ? teamOf.get(p.steamId)! : sideIn(i + 1, r.winner) === 'CT' ? 'A' : 'B';
      if (winnerTeam === 'A') scoreA++;
      else scoreB++;
    }
    const plant = get('bomb_planted').find((e) => e.tick >= r.startTick && e.tick <= r.endTick);
    rounds.push({
      number: i + 1,
      startTick: r.startTick,
      endTick: r.endTick,
      winnerSide: r.winner,
      winnerTeam,
      reason: r.reason,
      bombPlantTick: plant ? plant.tick : null,
      bombSite: plant ? String(plant.user_last_place_name || plant.site || '') || null : null,
      players,
      scoreA,
      scoreB,
    });
  });

  const roundSide = (round: number, steamId: string): Side | null =>
    rounds[round - 1]?.players.find((p) => p.steamId === steamId)?.side ?? sideOfPlayer.get(steamId) ?? null;

  // ---------- Kills ----------
  const kills: Kill[] = deaths.map((d) => {
    const round = roundOf(d.tick)!;
    const victim = sid(d.user_steamid)!;
    const attacker = sid(d.attacker_steamid);
    const t2 = Math.max(1, d.tick - 2);
    const rows = rowsAt(t2);
    const earlier = rowsAt(Math.max(1, t2 - SPEED_DT));
    const vRow = rows.find((r) => sid(r.steamid) === victim);
    const aRow = attacker ? rows.find((r) => sid(r.steamid) === attacker) : undefined;
    // Horizontal speed in units/s from the position change over SPEED_DT ticks.
    const speed = (r?: Row) => {
      const prev = r && earlier.find((e) => sid(e.steamid) === sid(r.steamid));
      if (!r || !prev) return 0;
      const dt = (num(r.tick) - num(prev.tick)) / TICK_RATE;
      return dt > 0 ? Math.hypot(num(r.X) - num(prev.X), num(r.Y) - num(prev.Y)) / dt : 0;
    };
    const snapshot: PlayerSnapshot[] = rows.map((r) => ({
      steamId: sid(r.steamid)!,
      name: r.name ?? names.get(sid(r.steamid)!) ?? '?',
      side: sideFromTeamNum(r.team_num)!,
      alive: !!r.is_alive,
      health: num(r.health),
      x: Math.round(num(r.X)),
      y: Math.round(num(r.Y)),
      z: Math.round(num(r.Z)),
      yaw: Math.round(num(r.yaw)),
      place: r.last_place_name ?? '',
      weapon: cleanWeapon(r.active_weapon_name),
    }));
    const inv: string[] = Array.isArray(vRow?.inventory) ? vRow!.inventory.map(String) : [];
    return {
      tick: d.tick,
      round,
      attacker: attacker === victim ? null : attacker,
      victim,
      assister: sid(d.assister_steamid),
      weapon: cleanWeapon(d.weapon),
      headshot: !!d.headshot,
      wallbang: num(d.penetrated) > 0,
      throughSmoke: !!d.thrusmoke,
      attackerBlind: !!d.attackerblind,
      noscope: !!d.noscope,
      distance: Math.round(num(d.distance)),
      victimSide: sideFromTeamNum(d.user_team_num) ?? roundSide(round, victim) ?? 'T',
      attackerSide: attacker ? sideFromTeamNum(d.attacker_team_num) ?? roundSide(round, attacker) : null,
      victimPlace: d.user_last_place_name || vRow?.last_place_name || '',
      victimSpeed: Math.round(speed(vRow)),
      victimFlashDuration: num(vRow?.flash_duration),
      victimEquipValue: num(vRow?.current_equip_value),
      victimGrenades: inv.filter((w) => GRENADE_INVENTORY.test(w)),
      attackerSpeed: aRow ? Math.round(speed(aRow)) : null,
      attackerEquipValue: aRow ? num(aRow.current_equip_value) : null,
      attackerHealth: aRow ? num(aRow.health) : null,
      snapshot,
    };
  });

  // ---------- Damage / blinds / utility ----------
  const hurts: Hurt[] = [];
  for (const h of get('player_hurt')) {
    const round = roundOf(h.tick);
    const victim = sid(h.user_steamid);
    if (!round || !victim || h.is_warmup_period) continue;
    hurts.push({ tick: h.tick, round, attacker: sid(h.attacker_steamid), victim, damage: num(h.dmg_health), weapon: cleanWeapon(h.weapon) });
  }
  const blinds: Blind[] = [];
  for (const b of get('player_blind')) {
    const round = roundOf(b.tick);
    const victim = sid(b.user_steamid);
    if (!round || !victim || b.is_warmup_period) continue;
    blinds.push({ tick: b.tick, round, attacker: sid(b.attacker_steamid), victim, duration: num(b.blind_duration) });
  }
  const utility: UtilityEvent[] = [];
  for (const w of get('weapon_fire')) {
    const type = GRENADES[String(w.weapon ?? '')];
    const thrower = sid(w.user_steamid);
    const round = roundOf(w.tick);
    if (!type || !thrower || !round || w.is_warmup_period) continue;
    utility.push({ tick: w.tick, round, thrower, type, x: Math.round(num(w.user_X)), y: Math.round(num(w.user_Y)) });
  }

  // ---------- Walkable area (rough map outline) ----------
  const walkable = buildWalkable(buf, roundSkeleton);

  const players: PlayerInfo[] = [...teamOf.entries()].map(([steamId, team]) => ({ steamId, name: names.get(steamId) ?? '?', team }));

  return {
    version: MATCH_DATA_VERSION,
    demoId,
    map,
    rankType: sharedRankType(tickRows),
    tickRate: TICK_RATE,
    players,
    rounds,
    kills,
    hurts,
    blinds,
    utility,
    walkable: walkable.points,
    bounds: walkable.bounds,
  };
}

const CELL = 48;
function buildWalkable(buf: Buffer, rounds: { startTick: number; endTick: number }[]) {
  const ticks: number[] = [];
  for (const r of rounds) for (let t = r.startTick; t <= r.endTick; t += TICK_RATE / 2) ticks.push(t);
  const cells = new Set<string>();
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  if (ticks.length) {
    const rows: Row[] = parseTicks(buf, ['X', 'Y', 'is_alive'], ticks) ?? [];
    for (const r of rows) {
      if (!r.is_alive) continue;
      const x = num(r.X, NaN), y = num(r.Y, NaN);
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      cells.add(`${Math.round(x / CELL)},${Math.round(y / CELL)}`);
    }
  }
  const points: [number, number][] = [...cells].map((c) => {
    const [cx, cy] = c.split(',').map(Number);
    const x = cx * CELL, y = cy * CELL;
    minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y);
    return [x, y];
  });
  if (!points.length) { minX = minY = -1000; maxX = maxY = 1000; }
  return { points, bounds: { minX, maxX, minY, maxY } };
}
