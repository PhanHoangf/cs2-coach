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
import { MATCH_DATA_VERSION, SIGHTING_GAP_SEC } from '../parser/constants';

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
  hitWindowTicks: 2,
  strafeBurstGapMs: 300,
  openingBurstGapMs: 500,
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
  firstHit: { ms: number; cls: WeaponClass }[];
  ttk: { ms: number; cls: WeaponClass }[];
  shots: { hit: boolean; cls: WeaponClass }[];
  counted: { speed: number; strafed: boolean; cls: WeaponClass }[];
}

export function emptySamples(): AimSamples {
  return { placement: [], firstHit: [], ttk: [], shots: [], counted: [] };
}

export interface ShotPass {
  samples: AimSamples;
  /** P's shots in tick order, only from rounds where P is listed. */
  shots: Shot[];
  /** Enemy firearm hurt by P -> index into `shots` of the shot that caused it. */
  hurtShot: Map<Hurt, number>;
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
        break;
      }
    }
  }

  const gapTicks = (AIM.strafeBurstGapMs / 1000) * m.tickRate;
  shots.forEach((s, i) => {
    const cls = weaponClass(s.weapon);
    if (cls === null) return;
    samples.shots.push({ hit: hitShots.has(i), cls });
    const max = MAX_SPEED[s.weapon];
    if (max === undefined || s.speed > MAX_PLAUSIBLE_SPEED_FACTOR * max) return;
    if (i > 0 && s.tick - shots[i - 1].tick <= gapTicks) return;
    samples.counted.push({ speed: s.speed, strafed: s.speed <= STRAFE_FRACTION * max, cls });
  });

  return { samples, shots, hurtShot };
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

/** Samples for one player. */
export function collectAimSamples(m: MatchData, steamId: string): AimSamples {
  const pass = shotPass(m, steamId);
  const samples = pass.samples;
  const burstGap = (AIM.openingBurstGapMs / 1000) * m.tickRate;
  const spanGap = SIGHTING_GAP_SEC * m.tickRate;
  const mySpans = (m.sightings ?? []).filter((s) => s.player === steamId);
  const myBlinds = (m.blinds ?? []).filter((b) => b.victim === steamId);
  for (const e of engagements(m, steamId, pass)) {
    const { firstHurt, firstShot, kill } = e;
    if (firstHurt && firstShot) {
      let i = pass.shots.indexOf(firstShot);
      while (
        i > 0 &&
        pass.shots[i - 1].round === firstShot.round &&
        pass.shots[i - 1].weapon === firstShot.weapon &&
        pass.shots[i].tick - pass.shots[i - 1].tick <= burstGap
      ) {
        i--;
      }
      const cls = weaponClass(firstShot.weapon);
      if (cls) {
        samples.firstHit.push({
          ms: ((firstHurt.tick - pass.shots[i].tick) / m.tickRate) * 1000,
          cls,
        });
      }
      // Placement runs from the original span start, even when an earlier fight with the
      // same enemy happened inside the span (DQ-2 a), so there is no re-engagement check.
      let span: Sighting | undefined;
      for (const s of mySpans) {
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
      if (
        span &&
        cls &&
        weaponClassByLabel(span.weapon) !== null &&
        !myBlinds.some(
          (b) => b.tick <= span.start && span.start <= b.tick + b.duration * m.tickRate,
        ) &&
        !(kill && kill.attacker === steamId && (kill.wallbang || kill.throughSmoke))
      ) {
        samples.placement.push({ deg: viewAngleDeg(span, firstShot), cls });
      }
    }
    if (
      kill &&
      kill.attacker === steamId &&
      kill.attackerSide &&
      kill.attackerSide !== kill.victimSide
    ) {
      const killCls = weaponClass(kill.weapon);
      if (killCls && firstHurt) {
        samples.ttk.push({
          ms: ((kill.tick - firstHurt.tick) / m.tickRate) * 1000,
          cls: killCls,
        });
      }
    }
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
    firstHit: keep(samples.flatMap((s) => s.firstHit)),
    ttk: keep(samples.flatMap((s) => s.ttk)),
    shots: keep(samples.flatMap((s) => s.shots)),
    counted: keep(samples.flatMap((s) => s.counted)),
  };
}

function metrics(s: AimSamples): AimMetrics {
  const enough = (n: number) => n >= AIM.minSamples;
  const hits = s.shots.filter((x) => x.hit).length;
  return {
    placement: {
      deg: enough(s.placement.length)
        ? Math.round(median(s.placement.map((x) => x.deg)) * 10) / 10
        : null,
      n: s.placement.length,
    },
    firstHit: {
      ms: enough(s.firstHit.length) ? Math.round(median(s.firstHit.map((x) => x.ms))) : null,
      n: s.firstHit.length,
    },
    ttk: {
      ms: enough(s.ttk.length) ? Math.round(median(s.ttk.map((x) => x.ms))) : null,
      n: s.ttk.length,
    },
    accuracy: {
      pct: enough(s.shots.length) ? Math.round((hits / s.shots.length) * 100) : null,
      hits,
      shots: s.shots.length,
    },
    counterStrafe: {
      pct: enough(s.counted.length)
        ? Math.round((s.counted.filter((x) => x.strafed).length / s.counted.length) * 100)
        : null,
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
      p.placement.length + p.firstHit.length + p.ttk.length + p.shots.length + p.counted.length >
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
    return { steamId, status: 'reanalysing', viewed: null, players: [], match: null };
  }
  const bySteam = new Map(m.players.map((p) => [p.steamId, collectAimSamples(m, p.steamId)]));
  const own = bySteam.get(steamId);
  return {
    steamId,
    status: 'ready',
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
