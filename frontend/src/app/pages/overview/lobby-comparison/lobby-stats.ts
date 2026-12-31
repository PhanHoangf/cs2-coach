import { InsightsResponse, PlayerTally } from '../../../core/types';
import { AIM_STATS, aimText } from '../../../shared/aim-stats';
import {
  damagePerRound,
  killsPerDeath,
  openingDuels,
  share,
  sumTallies,
} from '../../../shared/insights';

/** One stat that a tally answers, for the player and for the rest of the lobby alike. */
interface LobbyStat {
  name: string;
  note: string;
  /** Null for a stat that is a choice of play, not a skill. */
  better: 'higher' | 'lower' | null;
  /** Null when there is too little to say anything. */
  value: (t: PlayerTally, minSamples: number) => number | null;
  text: (v: number) => string;
}

const percent = (v: number) => `${Math.round(v)}%`;
const decimals = (digits: number) => (v: number) => v.toFixed(digits);

const PLAY_STATS: LobbyStat[] = [
  {
    name: 'K / D',
    note: '',
    better: 'higher',
    value: killsPerDeath,
    text: decimals(2),
  },
  {
    name: 'ADR',
    note: 'damage per round',
    better: 'higher',
    value: damagePerRound,
    text: decimals(0),
  },
  {
    name: 'Headshots',
    note: 'of kills',
    better: 'higher',
    value: (t, min) => share(t.headshotKills, t.kills, min),
    text: percent,
  },
  {
    name: 'Opening duels taken',
    note: 'of rounds',
    better: null,
    value: (t, min) => openingDuels(t, min).takenPct,
    text: percent,
  },
  {
    name: 'Opening duels won',
    note: 'of those taken',
    better: 'higher',
    value: (t, min) => openingDuels(t, min).wonPct,
    text: percent,
  },
  {
    name: 'Trade kills',
    note: 'per match',
    better: 'higher',
    value: (t) => t.trades.traded / Math.max(1, t.matches),
    text: decimals(1),
  },
  {
    name: 'Enemies flashed',
    note: 'per match',
    better: 'higher',
    value: (t) => t.utility.enemiesFlashed / Math.max(1, t.matches),
    text: decimals(1),
  },
  {
    name: 'HE + molotov damage',
    note: 'per match',
    better: 'higher',
    value: (t) => (t.utility.heDamage + t.utility.fireDamage) / Math.max(1, t.matches),
    text: decimals(1),
  },
];

export interface LobbyRow {
  name: string;
  note: string;
  help: string | null;
  you: string;
  lobby: string;
  /** Null when the two read the same, one is missing, or neither way is better. */
  verdict: 'better' | 'worse' | null;
}

/** The two values as shown, and whether yours is better. Numbers that read the same are equal. */
function compare(
  better: LobbyStat['better'],
  text: (v: number | null) => string,
  you: number | null,
  lobby: number | null,
): Pick<LobbyRow, 'you' | 'lobby' | 'verdict'> {
  const shown = { you: text(you), lobby: text(lobby) };
  if (!better || you === null || lobby === null || shown.you === shown.lobby) {
    return { ...shown, verdict: null };
  }
  const ahead = better === 'higher' ? you > lobby : you < lobby;
  return { ...shown, verdict: ahead ? 'better' : 'worse' };
}

/** The player next to the average of everyone else in the same matches. `aim` is empty without aim data. */
export function lobbyRows(insights: InsightsResponse): { play: LobbyRow[]; aim: LobbyRow[] } {
  const { demos, aim, rules } = insights;
  const you = sumTallies(demos);
  const lobby = sumTallies(demos.map((d) => d.lobby));
  return {
    play: PLAY_STATS.map((s) => ({
      name: s.name,
      note: s.note,
      help: null,
      ...compare(
        s.better,
        (v) => (v === null ? '–' : s.text(v)),
        s.value(you, rules.minSamples),
        s.value(lobby, rules.minSamples),
      ),
    })),
    aim: aim
      ? AIM_STATS.map((s) => ({
          name: s.name,
          note: '',
          help: s.help,
          ...compare(s.better, (v) => aimText(s, v), s.value(aim.overall), s.value(aim.lobby)),
        }))
      : [],
  };
}
