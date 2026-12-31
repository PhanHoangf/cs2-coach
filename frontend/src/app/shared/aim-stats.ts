import { AimMetrics, WeaponClass } from '../core/types';

export const NO_MAP_DATA_NOTE = 'Not available on this map (no map data)';

const DASH = '–';

/** One aim stat, described once for the tiles, the table and the summary. */
export interface AimStat {
  /** Full name, for tiles and the summary. */
  name: string;
  /** Table column header. */
  column: string;
  columnHelp?: string;
  help: string;
  /** Needs map geometry: there is no value on a map without map data. */
  needsMap: boolean;
  unit: '°' | ' ms' | '%';
  better: 'higher' | 'lower';
  value: (m: AimMetrics) => number | null;
  /** The value without its unit. */
  number: (v: number) => string;
  /** What the value was measured from: "24 duels", or "70 / 226 shots" with `of` between. */
  samples: (m: AimMetrics, of?: '/' | 'of') => string;
}

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const whole = (v: number) => String(Math.round(v));

export const AIM_STATS: AimStat[] = [
  {
    name: 'Crosshair placement',
    column: 'Placement °',
    columnHelp: 'Approximate',
    help: "Average angle the player's aim moved between first seeing the enemy and the first hit. Lower is better. First sight comes from line of sight on the map, so it is close to but not exactly what the player saw.",
    needsMap: true,
    unit: '°',
    better: 'lower',
    value: (m) => m.placement.deg,
    number: (v) => v.toFixed(1),
    samples: (m) => count(m.placement.n, 'duel', 'duels'),
  },
  {
    name: 'Time to damage',
    column: 'TTD ms',
    columnHelp: 'Time to damage',
    help: 'Time from first seeing the enemy to the first damage. Values of 1 s or more are left out (held angles, trigger discipline). Not reaction time: it combines placement, reaction, accuracy and fire rate.',
    needsMap: true,
    unit: ' ms',
    better: 'lower',
    value: (m) => m.ttd.ms,
    number: whole,
    samples: (m) => count(m.ttd.n, 'duel', 'duels'),
  },
  {
    name: 'Accuracy (enemy spotted)',
    column: 'Accuracy %',
    help: 'Hits divided by shots fired with the crosshair on or very near an enemy in sight. Spam and prefires are left out.',
    needsMap: true,
    unit: '%',
    better: 'higher',
    value: (m) => m.accuracy.pct,
    number: whole,
    samples: (m, of = '/') => `${m.accuracy.hits} ${of} ${m.accuracy.shots} shots`,
  },
  {
    name: 'Spray accuracy',
    column: 'Spray %',
    help: 'Rifles only. Hits divided by shots in sprays of 3 or more shots, with the crosshair on or very near an enemy in sight.',
    needsMap: true,
    unit: '%',
    better: 'higher',
    value: (m) => m.sprayAccuracy.pct,
    number: whole,
    samples: (m, of = '/') => `${m.sprayAccuracy.hits} ${of} ${m.sprayAccuracy.shots} spray shots`,
  },
  {
    name: 'Headshot accuracy',
    column: 'HS acc %',
    help: 'Share of hits that hit the head. AWP hits are left out.',
    needsMap: false,
    unit: '%',
    better: 'higher',
    value: (m) => m.headAccuracy.pct,
    number: whole,
    samples: (m, of = '/') => `${m.headAccuracy.head} ${of} ${m.headAccuracy.hits} hits`,
  },
  {
    name: 'Counter-strafing',
    column: 'Strafed %',
    help: "Rifles only. Share of shots fired while an enemy was in sight at under 34 % of the weapon's top speed. Crouched shots are left out.",
    needsMap: true,
    unit: '%',
    better: 'higher',
    value: (m) => m.counterStrafe.pct,
    number: whole,
    samples: (m) => count(m.counterStrafe.n, 'shot', 'shots'),
  },
];

/** "8.1°", "560 ms", "31%", or a dash. */
export const aimText = (stat: AimStat, v: number | null) =>
  v === null ? DASH : stat.number(v) + stat.unit;

/** A table cell: the number only, because the header carries the unit. */
export function aimCell(stat: AimStat, m: AimMetrics) {
  const v = stat.value(m);
  return v === null ? DASH : stat.number(v);
}

/** The typical speed behind counter-strafing, as "median 21 u/s". Null for other stats. */
export function medianSpeed(stat: AimStat, m: AimMetrics) {
  const speed = m.counterStrafe.medianSpeed;
  return stat.name === 'Counter-strafing' && speed !== null
    ? `median ${Math.round(speed)} u/s`
    : null;
}

const CLASS_ORDER: { key: WeaponClass; label: string }[] = [
  { key: 'rifle', label: 'Rifle' },
  { key: 'sniper', label: 'AWP/Scout' },
  { key: 'pistol', label: 'Pistol' },
  { key: 'smg', label: 'SMG' },
  { key: 'other', label: 'Other' },
];

/** One table row per weapon class that has data, in display order. */
export function classRows(byClass: Partial<Record<WeaponClass, AimMetrics>>) {
  return CLASS_ORDER.filter((c) => byClass[c.key]).map((c) => ({
    label: c.label,
    metrics: byClass[c.key]!,
  }));
}
