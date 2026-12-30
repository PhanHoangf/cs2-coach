import { DeathTag } from '../types';

/** All heuristic thresholds in one place. Units: seconds and Hammer units. */
export const THRESHOLDS = {
  tradeWindowSec: 5,
  isolatedDist: 900,
  crossfireWindowSec: 3,
  flashWindowSec: 2,
  /** A blind counts only when it lasts longer than this. */
  blindMinSec: 0.5,
  earlySec: 20,
  lateRemainingSec: 15,
  roundLengthSec: 115,
  movingSpeed: 110,
  stillSpeed: 60,
  unusedUtilMin: 2,
  ecoRatio: 2,
  ecoMinValue: 2500,
};

const T = THRESHOLDS;

/**
 * Every death tag: the label shown to the user and the rule the coach is told. `death-analyzer.ts`
 * applies the rules. The order here is the order of the digest's definitions.
 */
export const DEATH_TAGS: Record<DeathTag, { label: string; definition: string }> = {
  untraded: { label: 'Untraded', definition: `no teammate killed the killer within ${T.tradeWindowSec}s` },
  isolated: { label: 'Isolated (no teammate near)', definition: `nearest living teammate >${T.isolatedDist} units away` },
  crossfire: { label: 'Crossfired (2+ attackers)', definition: `damaged by 2+ enemies in last ${T.crossfireWindowSec}s` },
  flashed: { label: 'Flashed by enemy', definition: `blinded by an enemy flash in the ${T.flashWindowSec}s before death` },
  team_flashed: { label: 'Flashed by own team (or self)', definition: `blinded by a teammate's or own flash in the ${T.flashWindowSec}s before death` },
  opening: { label: 'Opening death', definition: 'first death of the round' },
  early: { label: 'Early-round death', definition: `<${T.earlySec}s into round` },
  late: { label: 'Late-round death (CT, no plant)', definition: `CT death in last ${T.lateRemainingSec}s with no plant` },
  moving: { label: 'Moving when killed', definition: `running >${T.movingSpeed}u/s while killer was still` },
  unused_util: { label: 'Died with unused utility', definition: `died holding ${T.unusedUtilMin}+ grenades with none thrown that round` },
  eco_loss: {
    label: 'Lost gun to cheaper loadout',
    definition: `had equipment worth at least $${T.ecoMinValue} and >${T.ecoRatio}x the killer's equipment value`,
  },
  never_seen: {
    label: 'Never saw the killer',
    definition:
      'the killer was never in line of sight and field of view that round before the death (computed from map geometry and smokes, so the tag is never set on maps without geometry data)',
  },
};

export const ALL_TAGS = Object.keys(DEATH_TAGS) as DeathTag[];
