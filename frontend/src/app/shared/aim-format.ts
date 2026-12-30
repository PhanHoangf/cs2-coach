import { AimMetrics, WeaponClass } from '../core/types';

export const PLACEMENT_TIP =
  "Angle the player's aim moved between first seeing the enemy and the first hit. Lower is better. First sight comes from line of sight on the map, so it is close to but not exactly what the player saw.";
export const TTD_TIP =
  'Time from first seeing the enemy to the first damage. Values of 1 s or more are left out (held angles, trigger discipline). Not reaction time: it combines placement, reaction, accuracy and fire rate.';
export const ACCURACY_TIP =
  'Hits divided by shots fired while an enemy was in sight. Shots with no enemy in sight (spam, prefires through walls or smoke) are left out.';
export const SPRAY_TIP =
  'Rifles only. Hits divided by shots in sprays of 3 or more shots, while an enemy was in sight.';
export const HEAD_TIP = 'Share of hits that hit the head. AWP hits are left out.';
export const STRAFE_TIP =
  "Rifles only. Share of shots fired while an enemy was in sight at under 34 % of the weapon's top speed. Crouched shots are left out.";
export const NO_MAP_DATA_NOTE = 'Not available on this map (no map data)';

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

export function fmtTtd(m: AimMetrics): AimText {
  const { ms, n } = m.ttd;
  return ms === null ? NO_DATA : { value: `${Math.round(ms)} ms`, note: count(n, 'duel', 'duels') };
}

export function fmtAccuracy(m: AimMetrics): AimText {
  const { pct, hits, shots } = m.accuracy;
  return pct === null
    ? NO_DATA
    : { value: `${Math.round(pct)} %`, note: `${hits} / ${shots} shots` };
}

export function fmtSpray(m: AimMetrics): AimText {
  const { pct, hits, shots } = m.sprayAccuracy;
  return pct === null
    ? NO_DATA
    : { value: `${Math.round(pct)} %`, note: `${hits} / ${shots} spray shots` };
}

export function fmtHead(m: AimMetrics): AimText {
  const { pct, head, hits } = m.headAccuracy;
  return pct === null ? NO_DATA : { value: `${Math.round(pct)} %`, note: `${head} / ${hits} hits` };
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
export const cellTtd = (m: AimMetrics) => (m.ttd.ms === null ? DASH : String(Math.round(m.ttd.ms)));
export const cellAccuracy = (m: AimMetrics) =>
  m.accuracy.pct === null ? DASH : String(Math.round(m.accuracy.pct));
export const cellSpray = (m: AimMetrics) =>
  m.sprayAccuracy.pct === null ? DASH : String(Math.round(m.sprayAccuracy.pct));
export const cellHead = (m: AimMetrics) =>
  m.headAccuracy.pct === null ? DASH : String(Math.round(m.headAccuracy.pct));
export const cellStrafe = (m: AimMetrics) =>
  m.counterStrafe.pct === null ? DASH : String(Math.round(m.counterStrafe.pct));

/** Tooltip text for table cells: the sample count. */
export const tipPlacement = (m: AimMetrics) => count(m.placement.n, 'duel', 'duels');
export const tipTtd = (m: AimMetrics) => count(m.ttd.n, 'duel', 'duels');
export const tipAccuracy = (m: AimMetrics) => `${m.accuracy.hits} / ${m.accuracy.shots} shots`;
export const tipSpray = (m: AimMetrics) =>
  `${m.sprayAccuracy.hits} / ${m.sprayAccuracy.shots} spray shots`;
export const tipHead = (m: AimMetrics) => `${m.headAccuracy.head} / ${m.headAccuracy.hits} hits`;
export const tipStrafe = (m: AimMetrics) => count(m.counterStrafe.n, 'shot', 'shots');
