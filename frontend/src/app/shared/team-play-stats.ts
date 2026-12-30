import { Clutch, GameRules, PlayerStats, TradeStats } from '../core/types';
import { ViewedPlayer } from './viewed-player';

const DASH = '–';

const percent = (part: number, whole: number) => `${Math.round((part / whole) * 100)}%`;

/** One trade stat, described once for the tiles and the match table: a count out of some chances. */
interface TradeStat {
  label: string;
  count: (t: TradeStats) => number;
  chances: 'chances' | 'closeChances';
}

const TRADE_KILLS: TradeStat = {
  label: 'Trade kills',
  count: (t) => t.traded,
  chances: 'chances',
};
const TRADED_BY_MATES: TradeStat = {
  label: 'Traded by teammates',
  count: (t) => t.tradedByMates,
  chances: 'chances',
};
const CLOSE_TRADES: TradeStat = {
  label: 'Close trades',
  count: (t) => t.closeTraded,
  chances: 'closeChances',
};
const CLOSE_UNTRADED: TradeStat = {
  label: 'Close, untraded',
  count: (t) => t.closeUntraded,
  chances: 'closeChances',
};

const TRADE_STATS = [TRADE_KILLS, TRADED_BY_MATES, CLOSE_TRADES, CLOSE_UNTRADED];

function tradeTiles(t: TradeStats, number: (count: number) => string) {
  return TRADE_STATS.map((s) => {
    const count = s.count(t);
    const of = t[s.chances];
    const close = s.chances === 'closeChances' ? 'close ' : '';
    return {
      label: s.label,
      value: number(count),
      note: of
        ? `${percent(count, of)} of ${of} ${close}${of === 1 ? 'chance' : 'chances'}`
        : `no ${close}chances`,
    };
  });
}

/** One player's trades in one match. */
export const matchTradeTiles = (t: TradeStats) => tradeTiles(t, String);

/** Trades summed over `matches` matches, shown per match. The shares are over all of them. */
export const perMatchTradeTiles = (t: TradeStats, matches: number) =>
  tradeTiles(t, (count) => (count / Math.max(1, matches)).toFixed(1));

/** What the trade stats count, with the backend's numbers filled in. */
export function tradeHelp(rules: GameRules, who: Pick<ViewedPlayer, 'name' | 'isYou'>): string {
  const was = `${who.name} ${who.isYou ? 'were' : 'was'}`;
  return (
    `A chance is a teammate killed by an enemy while ${was} alive, and a close one is within ` +
    `${rules.isolatedDist} units. A trade kills the killer within ${rules.tradeWindowSec} s.`
  );
}

const won = (clutches: Clutch[]) => clutches.filter((c) => c.won).length;

/** Clutches by the number of enemies, 1v1 to 1v5: how many were won of those played. */
export const clutchesByEnemies = (clutches: Clutch[]) =>
  [1, 2, 3, 4, 5].map((versus) => {
    const played = clutches.filter((c) => c.versus === versus);
    return {
      label: `1v${versus}`,
      value: played.length ? `${won(played)} of ${played.length}` : DASH,
      note: played.length ? `${percent(won(played), played.length)} won` : 'none played',
    };
  });

type TeamPlay = Pick<PlayerStats, 'trades' | 'clutches'>;

const tradeColumn = (s: TradeStat) => ({
  label: s.label,
  cell: (p: TeamPlay) => String(s.count(p.trades)),
});

/** One player in one match, for the table of everyone. */
export const TEAM_PLAY_COLUMNS: { label: string; cell: (p: TeamPlay) => string }[] = [
  { label: 'Chances', cell: (p) => String(p.trades.chances) },
  tradeColumn(TRADE_KILLS),
  tradeColumn(TRADED_BY_MATES),
  { label: 'Close chances', cell: (p) => String(p.trades.closeChances) },
  tradeColumn(CLOSE_TRADES),
  tradeColumn(CLOSE_UNTRADED),
  {
    label: 'Clutches won',
    cell: ({ clutches }) => (clutches.length ? `${won(clutches)}/${clutches.length}` : DASH),
  },
];
