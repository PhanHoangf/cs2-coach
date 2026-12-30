import { GameRules, RoundResult } from '../../../core/types';
import { roundRecord } from '../../../shared/round-record';

const BUYS: { buy: RoundResult['buy']; label: string }[] = [
  { buy: 'pistol', label: 'Pistol' },
  { buy: 'eco', label: 'Eco' },
  { buy: 'force', label: 'Force buy' },
  { buy: 'full', label: 'Full buy' },
];

const SITES = [
  { site: 'A', label: 'A site' },
  { site: 'B', label: 'B site' },
  { site: 'unknown', label: 'Unknown site' },
] as const;

/** Rounds won by side, by buy and after a plant. Null without rounds. */
export function roundReport(rounds: RoundResult[]) {
  if (!rounds.length) return null;
  const row = (label: string, pick: (r: RoundResult) => boolean) => ({
    label,
    ...roundRecord(rounds.filter(pick)),
  });
  const afterPlant = (side: RoundResult['side']) =>
    SITES.map(({ site, label }) => row(label, (r) => r.side === side && r.plant === site)).filter(
      (r) => r.played || r.label !== 'Unknown site',
    );

  return {
    total: roundRecord(rounds),
    groups: [
      {
        title: 'By side',
        rows: [row('T side', (r) => r.side === 'T'), row('CT side', (r) => r.side === 'CT')],
      },
      { title: 'By buy', rows: BUYS.map(({ buy, label }) => row(label, (r) => r.buy === buy)) },
      { title: 'Post-plant, on T side', rows: afterPlant('T') },
      { title: 'Retake, on CT side', rows: afterPlant('CT') },
    ],
  };
}

/** How the buys are told apart, with the backend's numbers filled in. `whose` is "your" or "Kim's". */
export function buyHelp({ forceBuyMin, fullBuyMin }: GameRules, whose: string): string {
  const usd = (n: number) => `$${n.toLocaleString('en-US')}`;
  return (
    `Buys go by ${whose} team's average equipment at the start of the round: eco below ${usd(forceBuyMin)}, ` +
    `force buy below ${usd(fullBuyMin)}, full buy from there. A pistol round is the first round of a half, ` +
    `if the average is below ${usd(forceBuyMin)}.`
  );
}
