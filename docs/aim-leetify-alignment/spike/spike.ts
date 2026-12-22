/**
 * Read-only spike for aim-leetify-alignment. Run from backend/:
 *   NODE_PATH=node_modules node -r ts-node/register/transpile-only \
 *     ../docs/aim-leetify-alignment/spike/spike.ts <demo.dem>... --me <steamId>
 * It only reads the .dem files and uses no database or backend server.
 * Part 1 (T-1): probes (skip with --no-probes). Part 2 (T-2): first-sight estimate, V-1..V-4 grid, TTD rules.
 * Later parts add the V-5..V-7 report.
 */
import * as fs from 'fs';
import * as path from 'path';
import { parseEvents, parseTicks } from '@laihoe/demoparser2';
import { parseDemo, sid, visTicks, visibleSamples, buildSightingSpans, VisCols } from '../../../backend/src/parser/parse-demo';
import { VIS_STEP } from '../../../backend/src/parser/constants';
import { MatchData } from '../../../backend/src/types';
import { shotPass, weaponClass, weaponClassByLabel, engagements, viewAngleDeg, MAX_SPEED } from '../../../backend/src/analysis/aim';

const TICK = 64;
const args = process.argv.slice(2);
const meIdx = args.indexOf('--me');
const me = meIdx >= 0 ? args[meIdx + 1] : undefined;
const demos = args.filter((a, i) => !a.startsWith('--') && (meIdx < 0 || i !== meIdx + 1));
const noProbes = args.includes('--no-probes');

const median = (v: number[]): number => {
  if (!v.length) return NaN;
  const s = [...v].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
};
const pct = (a: number, b: number) => (b ? `${((100 * a) / b).toFixed(1)}%` : 'n/a');
const f1 = (n: number) => (Number.isFinite(n) ? n.toFixed(1) : 'n/a');
const mb = (b: number) => (b / 1048576).toFixed(0);

/** Probe 1: the hitgroup field on player_hurt and its value counts. */
function probeHitgroup(buf: Buffer) {
  const rows: any[] = parseEvents(buf, ['player_hurt'], [], ['is_warmup_period']) ?? [];
  const keys = new Set<string>();
  const counts = new Map<string, number>();
  for (const r of rows) {
    if (r.is_warmup_period) continue;
    for (const k of Object.keys(r)) keys.add(k);
    const v = String(r.hitgroup);
    counts.set(v, (counts.get(v) ?? 0) + 1);
  }
  console.log(`  field candidates: ${[...keys].filter((k) => /hit|group/i.test(k)).join(', ') || 'none'}`);
  console.log(`  hitgroup values: ${[...counts].sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k}=${n}`).join(' ')}`);
}

/** Probe 2: velocity_X/Y at shot ticks against position deltas. */
function probeVelocity(buf: Buffer, m: MatchData) {
  const all = m.shots;
  const step = Math.max(1, Math.floor(all.length / 4000));
  const sample = all.filter((_, i) => i % step === 0);
  const deltas = [2, 4, 8];
  const ticks = [...new Set(sample.flatMap((s) => [s.tick, ...deltas.map((d) => Math.max(1, s.tick - d))]))].sort((a, b) => a - b);
  const rows: any[] = parseTicks(buf, ['X', 'Y', 'velocity_X', 'velocity_Y'], ticks) ?? [];
  const at = new Map<string, any>();
  for (const r of rows) {
    const id = sid(r.steamid);
    if (id) at.set(`${r.tick}:${id}`, r);
  }
  const vel: number[] = [];
  const d: Record<number, number[]> = { 2: [], 4: [], 8: [] };
  const diffVel2: number[] = [];
  let present = 0;
  let stillD8 = 0;
  let stillD8VelLow = 0;
  let stillD2 = 0;
  let stillD2VelLow = 0;
  for (const s of sample) {
    const cur = at.get(`${s.tick}:${s.shooter}`);
    if (!cur) continue;
    const hasVel = typeof cur.velocity_X === 'number' && typeof cur.velocity_Y === 'number';
    const v = hasVel ? Math.hypot(cur.velocity_X, cur.velocity_Y) : NaN;
    if (hasVel) {
      present++;
      vel.push(v);
    }
    const sp: Record<number, number> = {};
    for (const dt of deltas) {
      const prev = at.get(`${Math.max(1, s.tick - dt)}:${s.shooter}`);
      if (!prev) continue;
      sp[dt] = Math.hypot(cur.X - prev.X, cur.Y - prev.Y) / (dt / TICK);
      d[dt].push(sp[dt]);
    }
    if (hasVel && sp[2] !== undefined) diffVel2.push(Math.abs(v - sp[2]));
    if (hasVel && sp[8] !== undefined && sp[8] < 5) {
      stillD8++;
      if (v < 10) stillD8VelLow++;
    }
    if (hasVel && sp[2] !== undefined && sp[2] < 5) {
      stillD2++;
      if (v < 10) stillD2VelLow++;
    }
  }
  console.log(`  velocity: shots sampled ${sample.length} (of ${all.length}), rows with velocity_X/Y ${present}`);
  console.log(
    `  median speed u/s: velocity ${f1(median(vel))}, delta2 ${f1(median(d[2]))}, delta4 ${f1(median(d[4]))}, delta8 ${f1(median(d[8]))}`,
  );
  console.log(`  median |velocity - delta2| u/s: ${f1(median(diffVel2))}`);
  console.log(`  velocity < 10 where delta8 < 5: ${stillD8VelLow}/${stillD8} (${pct(stillD8VelLow, stillD8)})`);
  console.log(`  velocity < 10 where delta2 < 5: ${stillD2VelLow}/${stillD2} (${pct(stillD2VelLow, stillD2)})`);
}

/** Probe 3: P->enemy firearm hurts with no linked shot, for the match and for `me`. */
function probeUnlinked(m: MatchData) {
  const sides = new Map<number, Map<string, string>>();
  for (const r of m.rounds) sides.set(r.number, new Map(r.players.map((p) => [p.steamId, p.side])));
  const count = (who: string) => {
    let total = 0;
    for (const h of m.hurts) {
      if (h.attacker !== who || weaponClass(h.weapon) === null) continue;
      const rs = sides.get(h.round);
      const mine = rs?.get(who);
      const theirs = rs?.get(h.victim);
      if (mine && theirs && mine !== theirs) total++;
    }
    const linked = shotPass(m, who).hurtShot.size;
    return { total, linked };
  };
  let total = 0;
  let linked = 0;
  for (const p of m.players) {
    const c = count(p.steamId);
    total += c.total;
    linked += c.linked;
  }
  console.log(`  unlinked hurts, match: ${total - linked}/${total} (${pct(total - linked, total)})`);
  if (me) {
    const c = count(me);
    console.log(`  unlinked hurts, me: ${c.total - c.linked}/${c.total} (${pct(c.total - c.linked, c.total)})`);
  }
}

/** Probes 4 and 5: span counts per merge gap, and RSS after the widened visibility call. */
function probeSpansAndMemory(buf: Buffer, m: MatchData) {
  const visRound = new Map<number, number>();
  for (const r of m.rounds) for (const t of visTicks([r], VIS_STEP)) visRound.set(t, r.number);
  const grid = [...visRound.keys()];
  const before = process.memoryUsage().rss;
  const cols = parseTicks(
    buf,
    ['approximate_spotted_by', 'team_num', 'is_alive', 'X', 'Y', 'Z', 'pitch', 'yaw', 'duck_amount'],
    grid,
    undefined,
    true,
  ) as VisCols & Record<string, unknown[]>;
  const after = process.memoryUsage().rss;
  const have = ['X', 'Y', 'Z', 'pitch', 'yaw', 'duck_amount'].map((k) => `${k}:${Array.isArray(cols[k]) ? cols[k].length : 'missing'}`);
  console.log(`  widened vis call: ${grid.length} grid ticks, ${cols.tick?.length ?? 0} rows, columns ${have.join(' ')}`);
  console.log(`  RSS before ${mb(before)} MB, after ${mb(after)} MB, peak so far ${mb(process.resourceUsage().maxRSS * 1024)} MB`);

  const samplesByRound = new Map<number, { tick: number; viewer: string; target: string }[]>();
  for (const s of visibleSamples(cols)) {
    const round = visRound.get(s.tick);
    if (round === undefined) continue;
    (samplesByRound.get(round) ?? samplesByRound.set(round, []).get(round)!).push(s);
  }
  const out: string[] = [];
  for (const sec of [0.25, 0.5, 3]) {
    let n = 0;
    let mine = 0;
    for (const [round, samples] of samplesByRound) {
      const spans = buildSightingSpans(samples, round, sec * TICK);
      n += spans.length;
      if (me) mine += spans.filter((sp) => sp.player === me).length;
    }
    out.push(`${sec}s=${n}${me ? ` (me ${mine})` : ''}`);
  }
  console.log(`  sighting spans by merge gap: ${out.join('  ')}`);
}

// ---------------- Part 2 (T-2): first-sight estimate ----------------
const SPOT_MERGE_SEC = 0.25;
const FLAG_LATE_SEC = 0.5;
const SPAN_GAP_SEC = 3;
const CONE_PITCH_DEG = 35;
const wrap180 = (d: number) => ((((d + 180) % 360) + 360) % 360) - 180;

interface Pose {
  x: number;
  y: number;
  z: number;
  pitch: number;
  yaw: number;
  duck: number;
  team: number;
  alive: boolean;
}

/** Cone test as in design Parser 5: eye 64 (46 ducked), target body centre 40. */
function inCone(v: Pose, t: Pose, yawDeg: number): boolean {
  const eye = v.z + (v.duck > 0.5 ? 46 : 64);
  const dx = t.x - v.x;
  const dy = t.y - v.y;
  const dz = t.z + 40 - eye;
  const yawT = (Math.atan2(dy, dx) * 180) / Math.PI;
  const pitchT = (-Math.atan2(dz, Math.hypot(dx, dy)) * 180) / Math.PI;
  return Math.abs(wrap180(yawT - v.yaw)) <= yawDeg && Math.abs(pitchT - v.pitch) <= CONE_PITCH_DEG;
}

interface Span {
  round: number;
  player: string;
  enemy: string;
  start: number;
  end: number;
}

const quant = (v: number[], q: number): number => {
  if (!v.length) return NaN;
  const s = [...v].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(q * s.length))];
};

function part2(buf: Buffer, m: MatchData, skipGrid = false) {
  const visRound = new Map<number, number>();
  m.rounds.forEach((r, i) => {
    for (const t of visTicks([r], VIS_STEP)) visRound.set(t, i + 1);
  });
  const grid = [...visRound.keys()];
  const cols = parseTicks(
    buf,
    ['approximate_spotted_by', 'team_num', 'is_alive', 'X', 'Y', 'Z', 'pitch', 'yaw', 'duck_amount'],
    grid,
    undefined,
    true,
  ) as VisCols & Record<string, any[]>;
  const poseAt = new Map<string, Pose>();
  for (let i = 0; i < cols.tick.length; i++) {
    const id = sid(cols.steamid[i]);
    if (!id) continue;
    poseAt.set(`${cols.tick[i]}:${id}`, {
      x: cols.X[i],
      y: cols.Y[i],
      z: cols.Z[i],
      pitch: cols.pitch[i],
      yaw: cols.yaw[i],
      duck: cols.duck_amount[i],
      team: cols.team_num[i],
      alive: !!cols.is_alive[i],
    });
  }
  const samplesByRound = new Map<number, { tick: number; viewer: string; target: string }[]>();
  for (const s of visibleSamples(cols)) {
    const round = visRound.get(s.tick);
    if (round === undefined) continue;
    (samplesByRound.get(round) ?? samplesByRound.set(round, []).get(round)!).push(s);
  }
  const spans: Span[] = [...samplesByRound].flatMap(([round, samples]) =>
    buildSightingSpans(samples, round, SPOT_MERGE_SEC * TICK),
  );

  const firstHurtOf = new Map<string, number[]>();
  for (const h of m.hurts) {
    if (!h.attacker || weaponClass(h.weapon) === null) continue;
    const k = `${h.round}|${h.attacker}|${h.victim}`;
    (firstHurtOf.get(k) ?? firstHurtOf.set(k, []).get(k)!).push(h.tick);
  }
  for (const v of firstHurtOf.values()) v.sort((a, b) => a - b);

  const blinds = m.blinds ?? [];
  interface Elig {
    who: string;
    enemy: string;
    round: number;
    hurtTick: number;
    shot?: { pitch: number; yaw: number };
  }
  const elig: Elig[] = [];
  for (const p of m.players) {
    const pass = shotPass(m, p.steamId);
    for (const e of engagements(m, p.steamId, pass)) {
      const k = e.kill;
      if (!e.firstHurt || !k || k.attacker !== p.steamId || k.wallbang || k.throughSmoke) continue;
      if (!k.attackerSide || k.attackerSide === k.victimSide) continue;
      elig.push({ who: p.steamId, enemy: e.enemy, round: e.round, hurtTick: e.firstHurt.tick, shot: e.firstShot });
    }
  }

  const spansOf = new Map<string, Span[]>();
  for (const sp of spans) {
    const k = `${sp.round}|${sp.player}|${sp.enemy}`;
    (spansOf.get(k) ?? spansOf.set(k, []).get(k)!).push(sp);
  }
  for (const v of spansOf.values()) v.sort((a, b) => a.start - b.start);

  interface Pick {
    e: Elig;
    fsA: number;
    fsB: number;
    flagStart: number;
    late: boolean;
  }
  const result = (yawDeg: number, lookSec: number) => {
    const cap = lookSec * TICK;
    const fsCache = new Map<Span, { fs: number; late?: number }>();
    const fsOf = (sp: Span) => {
      let c = fsCache.get(sp);
      if (c) return c;
      const hurts = firstHurtOf.get(`${sp.round}|${sp.player}|${sp.enemy}`) ?? [];
      const late = hurts.find((t) => t >= sp.start - FLAG_LATE_SEC * TICK && t < sp.start);
      let anchor = sp.start;
      if (late !== undefined) anchor = Math.floor((late - 1) / VIS_STEP) * VIS_STEP;
      let t = anchor;
      for (;;) {
        const prev = t - VIS_STEP;
        if (anchor - prev > cap) break;
        if (visRound.get(prev) !== sp.round) break;
        const a = poseAt.get(`${prev}:${sp.player}`);
        const b = poseAt.get(`${prev}:${sp.enemy}`);
        if (!a || !b || !a.alive || !b.alive || a.team === b.team || !inCone(a, b, yawDeg)) break;
        t = prev;
      }
      c = { fs: t, late };
      fsCache.set(sp, c);
      return c;
    };
    const picks: Pick[] = [];
    let missed = 0;
    for (const e of elig) {
      const mine = spansOf.get(`${e.round}|${e.who}|${e.enemy}`) ?? [];
      let best: Span | undefined;
      for (const sp of mine) {
        const c = fsOf(sp);
        if (
          c.fs < e.hurtTick &&
          sp.start <= e.hurtTick &&
          sp.end + SPAN_GAP_SEC * TICK >= e.hurtTick &&
          (!best || c.fs > fsOf(best).fs)
        ) {
          best = sp;
        }
      }
      let late = false;
      if (!best) {
        best = mine.find((sp) => fsOf(sp).late === e.hurtTick && fsOf(sp).fs < e.hurtTick);
        late = !!best;
      }
      if (!best) {
        missed++;
        continue;
      }
      // Rule B: chain earlier spans of the pair whose gap to the next one is under 3 s.
      let fsB = fsOf(best).fs;
      let idx = mine.indexOf(best);
      while (idx > 0 && mine[idx].start - mine[idx - 1].end < SPAN_GAP_SEC * TICK) {
        idx--;
        fsB = Math.min(fsB, fsOf(mine[idx]).fs);
      }
      picks.push({ e, fsA: fsOf(best).fs, fsB, flagStart: best.start, late });
    }
    return { picks, missed, fsOf };
  };

  const weaponCache = new Map<string, string>();
  const fetchWeapons = (items: { tick: number; who: string }[]) => {
    const need = items.filter((i) => !weaponCache.has(`${i.tick}:${i.who}`));
    if (!need.length) return;
    const ticks = [...new Set(need.map((i) => i.tick))].sort((a, b) => a - b);
    const rows: any[] = parseTicks(buf, ['active_weapon_name'], ticks) ?? [];
    for (const r of rows) {
      const id = sid(r.steamid);
      if (id) weaponCache.set(`${r.tick}:${id}`, String(r.active_weapon_name ?? '').replace(/^weapon_/, ''));
    }
    for (const i of need) if (!weaponCache.has(`${i.tick}:${i.who}`)) weaponCache.set(`${i.tick}:${i.who}`, '');
  };

  const inR = (v: number, lo: number, hi: number) => (Number.isFinite(v) && v >= lo && v <= hi ? 'in' : 'OUT');
  const mineE = me ? elig.filter((e) => e.who === me).length : 0;
  console.log(`  eligible kills: match ${elig.length}${me ? `, me ${mineE}` : ''}`);
  if (!skipGrid) for (const yaw of [...(process.env.EXTRA_YAW ? process.env.EXTRA_YAW.split(',').map(Number) : []), 30, 45, 53]) {
    for (const look of [0.5, 1.0]) {
      const { picks, missed } = result(yaw, look);
      const cap = look * TICK;
      fetchWeapons(picks.map((p) => ({ tick: p.fsA, who: p.e.who })));
      const ms = (p: Pick, fs: number) => ((p.e.hurtTick - fs) / TICK) * 1000;
      const sel = (who?: string) => picks.filter((p) => !who || p.e.who === who);
      const ttd = (list: Pick[], rule: 'A' | 'B') => list.map((p) => ms(p, rule === 'A' ? p.fsA : p.fsB));
      const cut = (v: number[]) => v.filter((x) => x < 1000);
      const covMe = mineE ? (sel(me).length / mineE) * 100 : NaN;
      const a = cut(ttd(sel(), 'A'));
      const b = cut(ttd(sel(), 'B'));
      const aMe = cut(ttd(sel(me), 'A'));
      const bMe = cut(ttd(sel(me), 'B'));
      const gapMs = picks.map((p) => ((p.flagStart - p.fsA) / TICK) * 1000);
      const nonLate = picks.filter((p) => !p.late);
      const atCap = nonLate.filter((p) => p.flagStart - p.fsA >= cap).length;
      const plc = (list: Pick[]) => {
        const out: number[] = [];
        for (const p of list) {
          if (!p.e.shot) continue;
          if (weaponClassByLabel(weaponCache.get(`${p.fsA}:${p.e.who}`) ?? '') === null) continue;
          if (blinds.some((bl) => bl.victim === p.e.who && bl.tick <= p.fsA && p.fsA <= bl.tick + bl.duration * TICK)) continue;
          const pose = poseAt.get(`${p.fsA}:${p.e.who}`);
          if (pose) out.push(viewAngleDeg({ pitch: pose.pitch, yaw: pose.yaw }, p.e.shot));
        }
        return out;
      };
      const pm = plc(sel());
      const pme = plc(sel(me));
      const shareA = ttd(sel(), 'A').filter((x) => x >= 1000).length / Math.max(1, picks.length);
      const shareB = ttd(sel(), 'B').filter((x) => x >= 1000).length / Math.max(1, picks.length);
      console.log(
        `  ${yaw}/${look}` +
          ` | V1 ${((picks.length / elig.length) * 100).toFixed(1)}% (${picks.length}/${elig.length}, miss ${missed}; me ${Number.isFinite(covMe) ? covMe.toFixed(1) + '%' : 'n/a'})` +
          ` | V2 A ${f1(median(a))} ${inR(median(a), 300, 900)}, B ${f1(median(b))} ${inR(median(b), 300, 900)} (n ${a.length}/${b.length}; me A ${f1(median(aMe))} B ${f1(median(bMe))}; all-fights median A ${f1(median(ttd(sel(), 'A')))}; >=1s A ${(shareA * 100).toFixed(0)}% B ${(shareB * 100).toFixed(0)}%)` +
          ` | V3 med ${f1(median(gapMs))} ${inR(median(gapMs), 0, 500)} p90 ${f1(quant(gapMs, 0.9))} ${quant(gapMs, 0.9) < look * 1000 ? 'ok' : 'NOT<look'} cap ${atCap}/${nonLate.length} (${pct(atCap, nonLate.length)}) late ${picks.length - nonLate.length}` +
          ` | plc ${f1(median(pm))} deg (n ${pm.length}; me ${f1(median(pme))} n ${pme.length})`,
      );
    }
  }
  return { result, poseAt, spans, elig, weaponCache, fetchWeapons, blinds, visRound };
}

// ---------------- Part 3 (T-3): V-5..V-7, head formulas, GATE inputs ----------------
const P_CONE_YAW = 45;
const P_LOOKBACK = 0.5;
const REF = {
  ttd: [500, 680],
  plc: [5.52, 12.17],
  acc: [21, 46],
  spray: [17, 53],
  head: [5, 24],
  strafe: [65, 90],
  all: [14, 30],
} as const;
const mark = (v: number, r: readonly [number, number] | readonly number[]) =>
  Number.isFinite(v) ? (v >= r[0] && v <= r[1] ? 'in' : 'OUT') : 'n/a';
const timeIt = <T>(fn: () => T): [number, T] => {
  const t0 = process.hrtime.bigint();
  const out = fn();
  return [Number(process.hrtime.bigint() - t0) / 1e6, out];
};

interface Counts {
  shots: number;
  allShots: number;
  allHits: number;
  hits: number;
  sprayShots: number;
  sprayHits: number;
  headShotsSight: number; // in-sight non-AWP shots that hit the head
  nonAwpSight: number;
  hitShotsAll: number; // non-AWP hit shots, in sight or not
  headHitShotsAll: number;
  hitShotsSight: number;
  headHitShotsSight: number;
  counted: number;
  strafed: number;
  ttd: number[];
  plc: number[];
}
const zero = (): Counts => ({
  shots: 0, allShots: 0, allHits: 0, hits: 0, sprayShots: 0, sprayHits: 0, headShotsSight: 0, nonAwpSight: 0,
  hitShotsAll: 0, headHitShotsAll: 0, hitShotsSight: 0, headHitShotsSight: 0, counted: 0, strafed: 0, ttd: [], plc: [],
});
const add = (a: Counts, b: Counts) => {
  for (const k of Object.keys(a) as (keyof Counts)[]) {
    if (Array.isArray(a[k])) (a[k] as number[]).push(...(b[k] as number[]));
    else (a[k] as number) += b[k] as number;
  }
};
const rates = (c: Counts) => ({
  ttd: median(c.ttd),
  plc: median(c.plc),
  acc: (100 * c.hits) / c.shots,
  spray: (100 * c.sprayHits) / c.sprayShots,
  headS: (100 * c.headShotsSight) / c.nonAwpSight,
  headH: (100 * c.headHitShotsAll) / c.hitShotsAll,
  headHsight: (100 * c.headHitShotsSight) / c.hitShotsSight,
  strafe: (100 * c.strafed) / c.counted,
  all: (100 * c.allHits) / c.allShots,
});

function part3(buf: Buffer, m: MatchData, v3Bytes: number) {
  const ctx = part2(buf, m, true);
  const { result, poseAt, spans, weaponCache, fetchWeapons, blinds } = ctx;
  const { picks, fsOf } = result(P_CONE_YAW, P_LOOKBACK);

  // hitgroup per hurt: match player_hurt rows to m.hurts on (tick, attacker, victim, dmg)
  const hgRows: any[] = parseEvents(buf, ['player_hurt'], [], ['is_warmup_period']) ?? [];
  const hgQueue = new Map<string, string[]>();
  for (const r of hgRows) {
    if (r.is_warmup_period) continue;
    const k = `${r.tick}|${sid(r.attacker_steamid)}|${sid(r.user_steamid)}|${Math.round(Number(r.dmg_health))}`;
    (hgQueue.get(k) ?? hgQueue.set(k, []).get(k)!).push(String(r.hitgroup));
  }
  const hurtGroup = new Map<unknown, string>();
  for (const h of m.hurts) {
    const q = hgQueue.get(`${h.tick}|${h.attacker}|${h.victim}|${Math.round(h.damage)}`);
    if (q?.length) hurtGroup.set(h, q.shift()!);
  }

  // velocity and duck at every firearm shot tick
  const shotTicks = [...new Set(m.shots.map((s) => s.tick))].sort((a, b) => a - b);
  const [tDetail, rows] = timeIt(() => (parseTicks(buf, ['velocity_X', 'velocity_Y', 'duck_amount'], shotTicks) ?? []) as any[]);
  const det = new Map<string, any>();
  for (const r of rows) {
    const id = sid(r.steamid);
    if (id) det.set(`${r.tick}:${id}`, r);
  }

  // sight windows per player and round
  const win = new Map<string, [number, number][]>();
  const spansBy = new Map<string, typeof spans>();
  for (const sp of spans) (spansBy.get(sp.player) ?? spansBy.set(sp.player, []).get(sp.player)!).push(sp);
  const sightOf = (who: string, round: number, tick: number) => {
    const key = `${who}|${round}`;
    let w = win.get(key);
    if (!w) {
      const iv = (spansBy.get(who) ?? [])
        .filter((sp) => sp.round === round)
        .map((sp) => [fsOf(sp).fs, sp.end + 1 * TICK] as [number, number])
        .sort((a, b) => a[0] - b[0]);
      w = [];
      for (const x of iv) {
        const last = w[w.length - 1];
        if (last && x[0] <= last[1]) last[1] = Math.max(last[1], x[1]);
        else w.push([x[0], x[1]]);
      }
      win.set(key, w);
    }
    return w.some(([a, b]) => tick >= a && tick <= b);
  };

  const byPlayer = new Map<string, Counts>();
  for (const p of m.players) {
    const c = zero();
    const pass = shotPass(m, p.steamId);
    const shotHurts = new Map<number, unknown[]>();
    for (const [h, i] of pass.hurtShot) (shotHurts.get(i) ?? shotHurts.set(i, []).get(i)!).push(h);
    const shots = pass.shots;
    // spray marks: runs of same rifle weapon, same round, gap <= 200 ms, length >= 3
    const spray = new Array<boolean>(shots.length).fill(false);
    let runStart = 0;
    const closeRun = (end: number) => {
      if (end - runStart >= 3) for (let k = runStart; k < end; k++) spray[k] = true;
    };
    for (let i = 1; i <= shots.length; i++) {
      const cont =
        i < shots.length &&
        shots[i].weapon === shots[i - 1].weapon &&
        shots[i].round === shots[i - 1].round &&
        weaponClass(shots[i].weapon) === 'rifle' &&
        shots[i].tick - shots[i - 1].tick <= 0.2 * TICK;
      if (!cont) {
        closeRun(i);
        runStart = i;
      }
    }
    shots.forEach((s, i) => {
      const cls = weaponClass(s.weapon);
      if (cls === null) return;
      const hit = shotHurts.has(i);
      const sight = sightOf(p.steamId, s.round, s.tick);
      const head = (shotHurts.get(i) ?? []).some((h) => hurtGroup.get(h) === 'head');
      c.allShots++;
      if (hit) c.allHits++;
      if (s.weapon !== 'awp' && hit) {
        c.hitShotsAll++;
        if (head) c.headHitShotsAll++;
      }
      if (!sight) return;
      c.shots++;
      if (hit) c.hits++;
      if (s.weapon !== 'awp') {
        c.nonAwpSight++;
        if (head) c.headShotsSight++;
        if (hit) {
          c.hitShotsSight++;
          if (head) c.headHitShotsSight++;
        }
      }
      if (spray[i]) {
        c.sprayShots++;
        if (hit) c.sprayHits++;
      }
      if (cls === 'rifle') {
        const d = det.get(`${s.tick}:${s.shooter}`);
        const max = MAX_SPEED[s.weapon];
        if (!d || max === undefined || Number(d.duck_amount) > 0.5) return;
        const sp = Math.hypot(Number(d.velocity_X), Number(d.velocity_Y));
        if (!Number.isFinite(sp) || sp > 1.5 * max) return;
        c.counted++;
        if (sp <= 0.34 * max) c.strafed++;
      }
    });
    // placement and TTD from rule A picks
    fetchWeapons(picks.filter((x) => x.e.who === p.steamId).map((x) => ({ tick: x.fsA, who: x.e.who })));
    for (const x of picks) {
      if (x.e.who !== p.steamId) continue;
      const ms = ((x.e.hurtTick - x.fsA) / TICK) * 1000;
      if (weaponClassByLabel(weaponCache.get(`${x.fsA}:${x.e.who}`) ?? '') === null) continue;
      if (blinds.some((bl) => bl.victim === x.e.who && bl.tick <= x.fsA && x.fsA <= bl.tick + bl.duration * TICK)) continue;
      if (ms < 1000) c.ttd.push(ms);
      const pose = poseAt.get(`${x.fsA}:${x.e.who}`);
      if (pose && x.e.shot) c.plc.push(viewAngleDeg({ pitch: pose.pitch, yaw: pose.yaw }, x.e.shot));
    }
    byPlayer.set(p.steamId, c);
  }

  const pooled = zero();
  for (const c of byPlayer.values()) add(pooled, c);
  const fmt = (v: number, d = 1) => (Number.isFinite(v) ? v.toFixed(d) : 'n/a');
  const line = (name: string, c: Counts) => {
    const r = rates(c);
    return (
      `  ${name.padEnd(14)} ttd ${fmt(r.ttd, 0)} (n${c.ttd.length}) | plc ${fmt(r.plc)} (n${c.plc.length}) | acc ${fmt(r.acc)} (${c.hits}/${c.shots}) | spray ${fmt(r.spray)} (${c.sprayHits}/${c.sprayShots}) | ` +
      `headS ${fmt(r.headS)} (${c.headShotsSight}/${c.nonAwpSight}) headH ${fmt(r.headH)} (${c.headHitShotsAll}/${c.hitShotsAll}) headH-sight ${fmt(r.headHsight)} | strafe ${fmt(r.strafe)} (${c.strafed}/${c.counted}) | all ${fmt(r.all)} (${c.allHits}/${c.allShots}) kept ${pct(c.shots, c.allShots)}`
    );
  };
  console.log(`  V-5/V-6 at CONE_YAW ${P_CONE_YAW} CONE_PITCH ${CONE_PITCH_DEG} LOOKBACK ${P_LOOKBACK} (rule A):`);
  console.log(line('MATCH pooled', pooled));
  if (me && byPlayer.has(me)) console.log(line('ME', byPlayer.get(me)!));
  for (const p of m.players) if (p.steamId !== me) console.log(line(p.name.slice(0, 14), byPlayer.get(p.steamId)!));

  const marks = (r: ReturnType<typeof rates>) =>
    `ttd ${mark(r.ttd, REF.ttd)}, plc ${mark(r.plc, REF.plc)}, acc ${mark(r.acc, REF.acc)}, spray ${mark(r.spray, REF.spray)}, headS ${mark(r.headS, REF.head)}, headH ${mark(r.headH, REF.head)}, strafe ${mark(r.strafe, REF.strafe)}, all ${mark(r.all, REF.all)}`;
  console.log(`  reference marks MATCH: ${marks(rates(pooled))}`);
  if (me && byPlayer.has(me)) console.log(`  reference marks ME: ${marks(rates(byPlayer.get(me)!))}`);
  const per = [...byPlayer.values()].map(rates);
  const tally = (key: keyof ReturnType<typeof rates>, r: readonly number[]) => {
    const vals = per.map((x) => x[key]).filter(Number.isFinite);
    const inn = vals.filter((v) => v >= r[0] && v <= r[1]).length;
    return `${key} ${inn}/${vals.length} in [${fmt(Math.min(...vals))}..${fmt(Math.max(...vals))}]`;
  };
  console.log(
    `  per-player in range: ${[tally('ttd', REF.ttd), tally('plc', REF.plc), tally('acc', REF.acc), tally('spray', REF.spray), tally('headS', REF.head), tally('headH', REF.head), tally('strafe', REF.strafe), tally('all', REF.all)].join('; ')}`,
  );

  // V-7: size and parse cost
  const nRounds = m.rounds.length;
  const spans025 = spans.length;
  const extra = spans025 * 230 + m.shots.length * 15 + m.hurts.length * 20;
  const scaled = (extra * 30) / nRounds;
  console.log(
    `  V-7 size: v3 ${v3Bytes} B, rounds ${nRounds}, spans(0.25s) ${spans025}, shots ${m.shots.length}, hurts ${m.hurts.length}; extra ${extra} B, scaled to 30 rds ${(scaled / 1048576).toFixed(2)} MB (budget 1 MB) => ${scaled <= 1048576 ? 'within' : 'OVER'}; v4 total at 30 rds ${(((v3Bytes * 30) / nRounds + scaled) / 1048576).toFixed(2)} MB`,
  );
  const visRound = ctx.visRound;
  const grid = [...visRound.keys()];
  const call = (props: string[]) => timeIt(() => parseTicks(buf, props, grid, undefined, true))[0];
  const t3: number[] = [];
  const t9: number[] = [];
  for (let k = 0; k < 3; k++) {
    t3.push(call(['approximate_spotted_by', 'team_num', 'is_alive']));
    t9.push(call(['approximate_spotted_by', 'team_num', 'is_alive', 'X', 'Y', 'Z', 'pitch', 'yaw', 'duck_amount']));
  }
  const shotTicks8 = shotTicks.length;
  const [tDetail5] = timeIt(() => parseTicks(buf, ['X', 'Y', 'pitch', 'yaw', 'active_weapon_name'], shotTicks));
  console.log(
    `  V-7 time: vis call 3 props median ${fmt(median(t3), 0)} ms, 9 props median ${fmt(median(t9), 0)} ms (diff ${fmt(median(t9) - median(t3), 0)} ms); detail call over ${shotTicks8} shot ticks: v3 5 props ${fmt(tDetail5, 0)} ms, v4 velocity+duck props ${fmt(tDetail, 0)} ms; FS walk + sight maths are in-memory (not timed here, see T-7) => extra ~ ${fmt((median(t9) - median(t3)) / 1000 + tDetail / 1000, 1)} s (budget 30 s)`,
  );
  if (extra * 30 / nRounds > 1048576) {
    console.log('  (over budget at 0.25 s; 0.5 s gives the same span count, see T-1)');
  }
}

for (const file of demos) {
  const id = path.basename(file, '.dem');
  console.log(`\n=== ${id} ===`);
  const buf = fs.readFileSync(file);
  const m = parseDemo(buf, id);
  console.log(`  map ${m.map}, rounds ${m.rounds.length}, kills ${m.kills.length}, hurts ${m.hurts.length}, shots ${m.shots.length}, version ${m.version}`);
  if (!noProbes) {
    console.log(' hitgroup');
    probeHitgroup(buf);
    console.log(' velocity');
    probeVelocity(buf, m);
    console.log(' unlinked hurts');
    probeUnlinked(m);
    console.log(' spans and memory');
    probeSpansAndMemory(buf, m);
  }
  if (!args.includes('--part3-only')) {
    console.log(' first sight (T-2)');
    part2(buf, m, args.includes('--no-grid'));
  }
  console.log(' V-5..V-7 (T-3)');
  part3(buf, m, Buffer.byteLength(JSON.stringify(m)));
}
