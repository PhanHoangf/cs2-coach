import { AimMetrics, WeaponClass } from './types';

export const PLACEMENT_TIP =
  "Angle the player's aim moved between first spotting the enemy and the first hit. Lower is better. Approximate: based on the demo's spotted flag; duels where it turned on too late are left out.";
export const FIRST_HIT_TIP =
  "Time from the first shot of the player's opening burst to the first hit on that enemy. Not reaction time.";

export const CLASS_ORDER: { key: WeaponClass; label: string }[] = [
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

/** A formatted main value plus its muted note, shown as "value, note". */
export interface AimText {
  value: string;
  note: string;
}

const DASH = '–';
const NO_DATA: AimText = { value: DASH, note: 'not enough data' };

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function fmtPlacement(m: AimMetrics): AimText {
  const { deg, n } = m.placement;
  return deg === null ? NO_DATA : { value: `${deg.toFixed(1)}°`, note: count(n, 'duel', 'duels') };
}

export function fmtFirstHit(m: AimMetrics): AimText {
  const { ms, n } = m.firstHit;
  return ms === null ? NO_DATA : { value: `${Math.round(ms)} ms`, note: count(n, 'duel', 'duels') };
}

export function fmtTtk(m: AimMetrics): AimText {
  const { ms, n } = m.ttk;
  return ms === null ? NO_DATA : { value: `${Math.round(ms)} ms`, note: count(n, 'kill', 'kills') };
}

export function fmtAccuracy(m: AimMetrics): AimText {
  const { pct, hits, shots } = m.accuracy;
  return pct === null
    ? NO_DATA
    : { value: `${Math.round(pct)} %`, note: `${hits} / ${shots} shots` };
}

export function fmtStrafe(m: AimMetrics): AimText {
  const { pct, medianSpeed, n } = m.counterStrafe;
  if (pct === null) return NO_DATA;
  const speed = medianSpeed === null ? '' : `median ${Math.round(medianSpeed)} u/s, `;
  return { value: `${Math.round(pct)} %`, note: `${speed}${count(n, 'shot', 'shots')}` };
}

/** Table cells: the number only (the header carries the unit), or a dash. */
export const cellPlacement = (m: AimMetrics) =>
  m.placement.deg === null ? DASH : m.placement.deg.toFixed(1);
export const cellFirstHit = (m: AimMetrics) =>
  m.firstHit.ms === null ? DASH : String(Math.round(m.firstHit.ms));
export const cellTtk = (m: AimMetrics) => (m.ttk.ms === null ? DASH : String(Math.round(m.ttk.ms)));
export const cellAccuracy = (m: AimMetrics) =>
  m.accuracy.pct === null ? DASH : String(Math.round(m.accuracy.pct));
export const cellStrafe = (m: AimMetrics) =>
  m.counterStrafe.pct === null ? DASH : String(Math.round(m.counterStrafe.pct));

/** Tooltip text for table cells: the sample count. */
export const tipPlacement = (m: AimMetrics) => count(m.placement.n, 'duel', 'duels');
export const tipFirstHit = (m: AimMetrics) => count(m.firstHit.n, 'duel', 'duels');
export const tipTtk = (m: AimMetrics) => count(m.ttk.n, 'kill', 'kills');
export const tipAccuracy = (m: AimMetrics) => `${m.accuracy.hits} / ${m.accuracy.shots} shots`;
export const tipStrafe = (m: AimMetrics) => count(m.counterStrafe.n, 'shot', 'shots');
