import type {
  AimBreakdown,
  AimMetrics,
  AimResponse,
  Hurt,
  Kill,
  MatchData,
  Shot,
  Side,
  Sighting,
  WeaponClass,
} from '../types';
import { MATCH_DATA_VERSION } from '../parser/constants';

const classes: Record<WeaponClass, string[]> = {
  rifle: ['ak47', 'm4a1', 'm4a1_silencer', 'famas', 'galilar', 'aug', 'sg556'],
  sniper: ['awp', 'ssg08'],
  pistol: [
    'glock',
    'hkp2000',
    'usp_silencer',
    'p250',
    'fiveseven',
    'tec9',
    'cz75a',
    'deagle',
    'revolver',
    'elite',
  ],
  smg: ['mac10', 'mp9', 'mp7', 'mp5sd', 'ump45', 'p90', 'bizon'],
  other: ['nova', 'xm1014', 'sawedoff', 'mag7', 'negev', 'm249', 'g3sg1', 'scar20'],
};

/** Weapon class by name. Fire names and hurt names are both keys. */
export const WEAPON_CLASS: Record<string, WeaponClass> = Object.fromEntries(
  Object.entries(classes).flatMap(([cls, names]) => names.map((n) => [n, cls as WeaponClass])),
);

/** Plain lookup. Knives, grenades, inferno, c4, taser, world and unknown return null. */
export function weaponClass(w: string): WeaponClass | null {
  return Object.prototype.hasOwnProperty.call(WEAPON_CLASS, w) ? WEAPON_CLASS[w] : null;
}

/** In-game display name (`active_weapon_name`) with case and punctuation removed -> fire name. */
const LABEL_TO_FIRE: Record<string, string> = {
  ak47: 'ak47',
  m4a4: 'm4a1',
  m4a1s: 'm4a1_silencer',
  famas: 'famas',
  galilar: 'galilar',
  aug: 'aug',
  sg553: 'sg556',
  awp: 'awp',
  ssg08: 'ssg08',
  glock18: 'glock',
  p2000: 'hkp2000',
  usps: 'usp_silencer',
  p250: 'p250',
  fiveseven: 'fiveseven',
  tec9: 'tec9',
  cz75auto: 'cz75a',
  deserteagle: 'deagle',
  r8revolver: 'revolver',
  dualberettas: 'elite',
  mac10: 'mac10',
  mp9: 'mp9',
  mp7: 'mp7',
  mp5sd: 'mp5sd',
  ump45: 'ump45',
  p90: 'p90',
  ppbizon: 'bizon',
  nova: 'nova',
  xm1014: 'xm1014',
  sawedoff: 'sawedoff',
  mag7: 'mag7',
  negev: 'negev',
  m249: 'm249',
  g3sg1: 'g3sg1',
  scar20: 'scar20',
};

/** Class of a weapon given as a fire name or as a display name ("AK-47", "M4A1-S"). */
export function weaponClassByLabel(w: string): WeaponClass | null {
  const direct = weaponClass(w);
  if (direct) return direct;
  const fire = LABEL_TO_FIRE[w.toLowerCase().replace(/[^a-z0-9]/g, '')];
  return fire ? weaponClass(fire) : null;
}

/**
 * Hurt-event weapon name -> extra `weapon_fire` names that match it. Taken from one demo,
 * so extend it when another demo shows a mismatch (R-6).
 */
export const HURT_TO_FIRE: Record<string, string[]> = {
  m4a1: ['m4a1_silencer'],
  hkp2000: ['usp_silencer'],
  deagle: ['revolver'],
};

export function fireNamesFor(hurtWeapon: string): string[] {
  return [hurtWeapon, ...(HURT_TO_FIRE[hurtWeapon] ?? [])];
}

/** Unscoped running speed per weapon (units/s). */
export const MAX_SPEED: Record<string, number> = {
  ak47: 215,
  m4a1: 225,
  m4a1_silencer: 225,
  famas: 220,
  galilar: 215,
  aug: 220,
  sg556: 210,
  awp: 200,
  ssg08: 230,
  glock: 240,
  hkp2000: 240,
  usp_silencer: 240,
  p250: 240,
  fiveseven: 240,
  tec9: 240,
  cz75a: 240,
  elite: 240,
  deagle: 230,
  revolver: 220,
  mac10: 240,
  mp9: 240,
  bizon: 240,
  mp7: 220,
  mp5sd: 235,
  ump45: 230,
  p90: 230,
  nova: 220,
  xm1014: 215,
  sawedoff: 210,
  mag7: 225,
  negev: 150,
  m249: 195,
  g3sg1: 215,
  scar20: 215,
};

export const STRAFE_FRACTION = 0.34;
/** A shot faster than this multiple of the weapon's top speed is a position jump, not movement. */
export const MAX_PLAUSIBLE_SPEED_FACTOR = 1.5;

export const AIM = {
  engagementGapSec: 3,
  /** A sighting span still counts as running this many seconds after it ends. */
  spanGapSec: 3,
  hitWindowTicks: 2,
  /** A sighting window runs this many seconds past the end of the sighting. */
  recentSec: 1,
  /** Largest gap between two shots of one spray. */
  sprayGapMs: 200,
  ttdMaxMs: 1000,
  minSamples: 3,
};

interface ViewAngle {
  pitch: number;
  yaw: number;
}

function unit(a: ViewAngle): [number, number, number] {
  const p = (a.pitch * Math.PI) / 180;
  const y = (a.yaw * Math.PI) / 180;
  return [Math.cos(p) * Math.cos(y), Math.cos(p) * Math.sin(y), -Math.sin(p)];
}

/** Angle in degrees between two view directions (pitch positive = looking down). */
export function viewAngleDeg(a: ViewAngle, b: ViewAngle): number {
  const [ax, ay, az] = unit(a);
  const [bx, by, bz] = unit(b);
  const dot = Math.min(1, Math.max(-1, ax * bx + ay * by + az * bz));
  return (Math.acos(dot) * 180) / Math.PI;
}

export interface AimSamples {
  placement: { deg: number; cls: WeaponClass }[];
  /** Time from first sight to the first damage, only when under `ttdMaxMs`. */
  ttd: { ms: number; cls: WeaponClass }[];
  /** Firearm shots with an enemy in sight. */
  shots: { hit: boolean; cls: WeaponClass }[];
  /** Spray shots (3 or more in a row) with an enemy in sight. */
  spray: { hit: boolean; cls: WeaponClass }[];
  /** Every hit shot except AWP, in sight or not. */
  hits: { head: boolean; cls: WeaponClass }[];
  counted: { speed: number; strafed: boolean; cls: WeaponClass }[];
}

export function emptySamples(): AimSamples {
  return { placement: [], ttd: [], shots: [], spray: [], hits: [], counted: [] };
}

export interface ShotPass {
  samples: AimSamples;
  /** P's shots in tick order, only from rounds where P is listed. */
  shots: Shot[];
  /** Enemy firearm hurt by P -> index into `shots` of the shot that caused it. */
  hurtShot: Map<Hurt, number>;
  /** Index into `shots` -> the hurts that shot caused (a shotgun shot can have several). */
  shotHurts: Map<number, Hurt[]>;
}

type Windows = Map<number, [number, number][]>;

/** Per round, the spans in which P has an enemy in sight, each extended by `recentSec`, merged. */
export function sightWindows(m: MatchData, steamId: string): Windows {
  const out: Windows = new Map();
  if (m.geometryId === null) return out;
  const tail = AIM.recentSec * m.tickRate;
  for (const s of m.sightings ?? []) {
    if (s.player !== steamId) continue;
    const list = out.get(s.round);
    if (list) list.push([s.start, s.end + tail]);
    else out.set(s.round, [[s.start, s.end + tail]]);
  }
  for (const [round, list] of out) {
    list.sort((a, b) => a[0] - b[0]);
    const merged: [number, number][] = [];
    for (const w of list) {
      const last = merged[merged.length - 1];
      if (last && w[0] <= last[1]) last[1] = Math.max(last[1], w[1]);
      else merged.push([w[0], w[1]]);
    }
    out.set(round, merged);
  }
  return out;
}

/** True when the tick lies inside a window of that round (ends included). */
export function inSight(windows: Windows, round: number, tick: number): boolean {
  const list = windows.get(round);
  if (!list) return false;
  let lo = 0;
  let hi = list.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (list[mid][0] > tick) hi = mid - 1;
    else if (list[mid][1] < tick) lo = mid + 1;
    else return true;
  }
  return false;
}

/** Marks shots that belong to a run of 3 or more rifle shots of one weapon, each gap within the limit. */
export function sprayFlags(shots: Shot[], tickRate: number): boolean[] {
  const gap = (AIM.sprayGapMs / 1000) * tickRate;
  const flags = new Array<boolean>(shots.length).fill(false);
  let start = 0;
  const close = (end: number) => {
    if (end - start >= 3 && weaponClass(shots[start].weapon) === 'rifle') {
      for (let i = start; i < end; i++) flags[i] = true;
    }
  };
  for (let i = 1; i <= shots.length; i++) {
    const continues =
      i < shots.length &&
      shots[i].round === shots[i - 1].round &&
      shots[i].weapon === shots[i - 1].weapon &&
      shots[i].tick - shots[i - 1].tick <= gap;
    if (!continues) {
      close(i);
      start = i;
    }
  }
  return flags;
}

function sideMap(m: MatchData): Map<number, Map<string, Side>> {
  const out = new Map<number, Map<string, Side>>();
  for (const r of m.rounds) {
    out.set(r.number, new Map(r.players.map((p) => [p.steamId, p.side])));
  }
  return out;
}

/** Shot pass for one player: accuracy and counter-strafing samples, plus the hurt-to-shot links. */
export function shotPass(m: MatchData, steamId: string): ShotPass {
  const sides = sideMap(m);
  const samples = emptySamples();
  const shots = (m.shots ?? [])
    .filter((s) => s.shooter === steamId && sides.get(s.round)?.has(steamId))
    .sort((a, b) => a.tick - b.tick);

  const hurtShot = new Map<Hurt, number>();
  const shotHurts = new Map<number, Hurt[]>();
  const hitShots = new Set<number>();
  for (const h of m.hurts) {
    if (h.attacker !== steamId || weaponClass(h.weapon) === null) continue;
    const roundSides = sides.get(h.round);
    const mine = roundSides?.get(steamId);
    const theirs = roundSides?.get(h.victim);
    if (!mine || !theirs || mine === theirs) continue;
    const names = fireNamesFor(h.weapon);
    let lo = 0;
    let hi = shots.length - 1;
    let idx = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (shots[mid].tick <= h.tick) {
        idx = mid;
        lo = mid + 1;
      } else hi = mid - 1;
    }
    for (let i = idx; i >= 0 && shots[i].tick >= h.tick - AIM.hitWindowTicks; i--) {
      if (names.includes(shots[i].weapon)) {
        hurtShot.set(h, i);
        hitShots.add(i);
        const linked = shotHurts.get(i);
        if (linked) linked.push(h);
        else shotHurts.set(i, [h]);
        break;
      }
    }
  }

  const windows = sightWindows(m, steamId);
  const spray = sprayFlags(shots, m.tickRate);
  shots.forEach((s, i) => {
    const cls = weaponClass(s.weapon);
    if (cls === null) return;
    const hit = hitShots.has(i);
    if (hit && s.weapon !== 'awp') {
      const head = (shotHurts.get(i) ?? []).some((h) => h.hitgroup === 'head');
      samples.hits.push({ head, cls });
    }
    if (!inSight(windows, s.round, s.tick)) return;
    samples.shots.push({ hit, cls });
    if (spray[i]) samples.spray.push({ hit, cls });
    const max = MAX_SPEED[s.weapon];
    if (cls !== 'rifle' || s.ducked || max === undefined) return;
    if (s.speed > MAX_PLAUSIBLE_SPEED_FACTOR * max) return;
    samples.counted.push({ speed: s.speed, strafed: s.speed <= STRAFE_FRACTION * max, cls });
  });

  return { samples, shots, hurtShot, shotHurts };
}

/** One fight between P and one enemy E in one round, from damage and kills only (D-12). */
export interface Engagement {
  player: string;
  enemy: string;
  round: number;
  /** First firearm hurt by P on E. */
  firstHurt?: Hurt;
  /** The shot that caused `firstHurt`, when it was found. */
  firstShot?: Shot;
  /** The first kill between the two, in either direction. */
  kill?: Kill;
}

interface Point {
  tick: number;
  hurt?: Hurt;
  kill?: Kill;
}

/** Splits P's fights into engagements. Sightings are not points. */
export function engagements(m: MatchData, steamId: string, pass: ShotPass): Engagement[] {
  const sides = sideMap(m);
  const gap = AIM.engagementGapSec * m.tickRate;
  const byPair = new Map<string, { round: number; enemy: string; points: Point[] }>();
  const add = (round: number, enemy: string, p: Point) => {
    const key = `${round}|${enemy}`;
    const entry = byPair.get(key);
    if (entry) entry.points.push(p);
    else byPair.set(key, { round, enemy, points: [p] });
  };
  const opposed = (round: number, other: string) => {
    const r = sides.get(round);
    const mine = r?.get(steamId);
    const theirs = r?.get(other);
    return !!mine && !!theirs && mine !== theirs;
  };
  for (const h of m.hurts) {
    if (weaponClass(h.weapon) === null) continue;
    if (h.attacker === steamId && opposed(h.round, h.victim)) {
      add(h.round, h.victim, { tick: h.tick, hurt: h });
    } else if (h.victim === steamId && h.attacker && opposed(h.round, h.attacker)) {
      add(h.round, h.attacker, { tick: h.tick, hurt: h });
    }
  }
  for (const k of m.kills) {
    if (k.attacker === steamId && opposed(k.round, k.victim)) {
      add(k.round, k.victim, { tick: k.tick, kill: k });
    } else if (k.victim === steamId && k.attacker && opposed(k.round, k.attacker)) {
      add(k.round, k.attacker, { tick: k.tick, kill: k });
    }
  }

  const out: Engagement[] = [];
  for (const { round, enemy, points } of byPair.values()) {
    // A kill sorts after damage on the same tick so it closes the engagement last.
    points.sort((a, b) => a.tick - b.tick || Number(!!a.kill) - Number(!!b.kill));
    let cur: Engagement | null = null;
    let last = 0;
    for (const p of points) {
      if (cur && p.tick - last > gap) cur = null;
      if (!cur) {
        cur = { player: steamId, enemy, round };
        out.push(cur);
      }
      last = p.tick;
      if (p.hurt && !cur.firstHurt && p.hurt.attacker === steamId) {
        cur.firstHurt = p.hurt;
        const i = pass.hurtShot.get(p.hurt);
        if (i !== undefined) cur.firstShot = pass.shots[i];
      }
      if (p.kill) {
        cur.kill = p.kill;
        cur = null;
      }
    }
  }
  return out;
}

/**
 * First sight of an engagement, rule A: the latest sighting of (P, E, round) that started
 * before the first hurt and whose end is within `spanGapSec` of it. The sight chain of rule B
 * differs by 0-16 ms on real demos (GATE, DQ-1), so it is not used.
 */
export function pickFirstSight(
  spans: Sighting[],
  e: Engagement,
  tickRate: number,
): Sighting | undefined {
  const { firstHurt } = e;
  if (!firstHurt) return undefined;
  const spanGap = AIM.spanGapSec * tickRate;
  let span: Sighting | undefined;
  for (const s of spans) {
    if (
      s.enemy === e.enemy &&
      s.round === e.round &&
      s.start < firstHurt.tick &&
      s.end + spanGap >= firstHurt.tick &&
      (!span || s.start > span.start)
    ) {
      span = s;
    }
  }
  return span;
}

/** Samples for one player. */
export function collectAimSamples(m: MatchData, steamId: string): AimSamples {
  const pass = shotPass(m, steamId);
  const samples = pass.samples;
  if (m.geometryId === null) return samples;
  const mySpans = (m.sightings ?? []).filter((s) => s.player === steamId);
  const myBlinds = (m.blinds ?? []).filter((b) => b.victim === steamId);
  for (const e of engagements(m, steamId, pass)) {
    const { firstHurt, firstShot, kill } = e;
    if (!firstHurt) continue;
    // Placement and time to damage run from the original span start, even when an earlier
    // fight with the same enemy happened inside the span (DQ-2 a).
    const span = pickFirstSight(mySpans, e, m.tickRate);
    if (
      !span ||
      weaponClassByLabel(span.weapon) === null ||
      myBlinds.some((b) => b.tick <= span.start && span.start <= b.tick + b.duration * m.tickRate) ||
      (kill && kill.attacker === steamId && (kill.wallbang || kill.throughSmoke))
    ) {
      continue;
    }
    const shotCls = firstShot ? weaponClass(firstShot.weapon) : null;
    if (firstShot && shotCls) {
      samples.placement.push({ deg: viewAngleDeg(span, firstShot), cls: shotCls });
    }
    const hurtCls = weaponClass(firstHurt.weapon);
    const ms = ((firstHurt.tick - span.start) / m.tickRate) * 1000;
    if (hurtCls && ms < AIM.ttdMaxMs) samples.ttd.push({ ms, cls: hurtCls });
  }
  return samples;
}

function median(values: number[]): number {
  const v = [...values].sort((a, b) => a - b);
  const mid = v.length >> 1;
  return v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2;
}

function pooled(samples: AimSamples[], cls?: WeaponClass): AimSamples {
  const keep = <T extends { cls: WeaponClass }>(xs: T[]) =>
    cls ? xs.filter((x) => x.cls === cls) : xs;
  return {
    placement: keep(samples.flatMap((s) => s.placement)),
    ttd: keep(samples.flatMap((s) => s.ttd)),
    shots: keep(samples.flatMap((s) => s.shots)),
    spray: keep(samples.flatMap((s) => s.spray)),
    hits: keep(samples.flatMap((s) => s.hits)),
    counted: keep(samples.flatMap((s) => s.counted)),
  };
}

function metrics(s: AimSamples): AimMetrics {
  const enough = (n: number) => n >= AIM.minSamples;
  const whole = (part: number, total: number) =>
    enough(total) ? Math.round((part / total) * 100) : null;
  const hits = s.shots.filter((x) => x.hit).length;
  const sprayHits = s.spray.filter((x) => x.hit).length;
  const head = s.hits.filter((x) => x.head).length;
  return {
    placement: {
      deg: enough(s.placement.length)
        ? Math.round(median(s.placement.map((x) => x.deg)) * 10) / 10
        : null,
      n: s.placement.length,
    },
    ttd: {
      ms: enough(s.ttd.length) ? Math.round(median(s.ttd.map((x) => x.ms))) : null,
      n: s.ttd.length,
    },
    accuracy: { pct: whole(hits, s.shots.length), hits, shots: s.shots.length },
    sprayAccuracy: { pct: whole(sprayHits, s.spray.length), hits: sprayHits, shots: s.spray.length },
    headAccuracy: { pct: whole(head, s.hits.length), head, hits: s.hits.length },
    counterStrafe: {
      pct: whole(s.counted.filter((x) => x.strafed).length, s.counted.length),
      medianSpeed: enough(s.counted.length)
        ? Math.round(median(s.counted.map((x) => x.speed)))
        : null,
      n: s.counted.length,
    },
  };
}

/** Pools raw samples (never medians of medians) and summarizes overall and per weapon class. */
export function summarizeAim(samples: AimSamples[]): AimBreakdown {
  const byClass: Partial<Record<WeaponClass, AimMetrics>> = {};
  for (const cls of Object.keys(classes) as WeaponClass[]) {
    const p = pooled(samples, cls);
    if (
      p.placement.length +
        p.ttd.length +
        p.shots.length +
        p.spray.length +
        p.hits.length +
        p.counted.length >
      0
    ) {
      byClass[cls] = metrics(p);
    }
  }
  return { overall: metrics(pooled(samples)), byClass };
}

/** True when the cached match is at the current data version and carries shots. */
export function hasAimData(m: MatchData): boolean {
  return m.version === MATCH_DATA_VERSION && Array.isArray(m.shots);
}

/** Aim stats for one match: every player, the pooled match, and the viewed player's breakdown. */
export function matchAim(m: MatchData, steamId: string): AimResponse {
  if (!hasAimData(m)) {
    return {
      steamId,
      status: 'reanalysing',
      mapData: true,
      viewed: null,
      players: [],
      match: null,
    };
  }
  const bySteam = new Map(m.players.map((p) => [p.steamId, collectAimSamples(m, p.steamId)]));
  const own = bySteam.get(steamId);
  return {
    steamId,
    status: 'ready',
    mapData: m.geometryId !== null,
    viewed: own ? summarizeAim([own]) : null,
    players: m.players.map((p) => ({
      steamId: p.steamId,
      name: p.name,
      team: p.team,
      aim: summarizeAim([bySteam.get(p.steamId)!]).overall,
    })),
    match: summarizeAim([...bySteam.values()]).overall,
  };
}
