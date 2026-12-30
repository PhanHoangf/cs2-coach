import { UtilityStats } from '../core/types';

const DASH = '–';

const seconds = (sum: number, blinds: number) => (blinds ? `${(sum / blinds).toFixed(1)} s` : DASH);
const blindNote = (sum: number, blinds: number) =>
  blinds ? `${seconds(sum, blinds)} average blind` : 'none blinded';
const flashbangs = (n: number) => `${n} ${n === 1 ? 'flashbang' : 'flashbangs'}`;

/** Share of the thrown flashbangs that led to a kill, or a dash when none were thrown. */
const killFlashShare = (u: UtilityStats) =>
  u.flashesThrown ? `${Math.round((u.killFlashes / u.flashesThrown) * 100)}%` : DASH;

/** One utility stat, described once for the match table and the table by map. */
interface UtilityColumn {
  label: string;
  /** One player in one match. */
  cell: (u: UtilityStats) => string;
  /** Averaged over some matches. Columns without it are left out of the table by map. */
  perMatch?: (u: UtilityStats, matches: number) => string;
}

/** A plain sum, averaged with `digits` decimals. */
const amount = (label: string, pick: (u: UtilityStats) => number, digits: number) => ({
  label,
  cell: (u: UtilityStats) => String(pick(u)),
  perMatch: (u: UtilityStats, matches: number) => (pick(u) / matches).toFixed(digits),
});

export const UTILITY_COLUMNS: UtilityColumn[] = [
  { label: 'Flashes', cell: (u) => String(u.flashesThrown) },
  amount('Enemies flashed', (u) => u.enemiesFlashed, 1),
  { label: 'Avg blind', cell: (u) => seconds(u.enemyBlindSec, u.enemiesFlashed) },
  amount('Team flashed', (u) => u.teammatesFlashed, 1),
  { label: 'Flash → kill', cell: (u) => String(u.killFlashes), perMatch: killFlashShare },
  amount('HE dmg', (u) => u.heDamage, 0),
  amount('Molly dmg', (u) => u.fireDamage, 0),
  { label: 'Team dmg', cell: (u) => String(u.teamDamage) },
];

export interface UtilityTile {
  label: string;
  value: string;
  note: string;
}

function tiles(
  u: UtilityStats,
  number: (sum: number) => string,
  flashesToKills: { value: string; note: string },
): UtilityTile[] {
  return [
    {
      label: 'Enemies flashed',
      value: number(u.enemiesFlashed),
      note: blindNote(u.enemyBlindSec, u.enemiesFlashed),
    },
    {
      label: 'Teammates flashed',
      value: number(u.teammatesFlashed),
      note: blindNote(u.teammateBlindSec, u.teammatesFlashed),
    },
    { label: 'Flashes to kills', ...flashesToKills },
    {
      label: 'HE + molotov damage',
      value: number(u.heDamage + u.fireDamage),
      note: `HE ${number(u.heDamage)} · molotov ${number(u.fireDamage)} · on team ${number(u.teamDamage)}`,
    },
  ];
}

/** One player's utility in one match. */
export function matchTiles(u: UtilityStats): UtilityTile[] {
  const [enemies, ...rest] = tiles(u, String, {
    value: String(u.killFlashes),
    note: u.flashesThrown ? `of ${flashbangs(u.flashesThrown)} thrown` : 'no flashbangs thrown',
  });
  if (u.enemiesFlashed) enemies.note += `, ${u.enemyBlindSec.toFixed(0)} s in total`;
  return [enemies, ...rest];
}

/** Utility summed over `matches` matches, shown per match. */
export function perMatchTiles(u: UtilityStats, matches: number): UtilityTile[] {
  return tiles(u, (sum) => (sum / matches).toFixed(1), {
    value: killFlashShare(u),
    note: u.flashesThrown
      ? `${u.killFlashes} of ${flashbangs(u.flashesThrown)}`
      : 'no flashbangs thrown',
  });
}
