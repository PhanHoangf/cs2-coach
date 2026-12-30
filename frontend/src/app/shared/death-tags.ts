import { DeathTag, GameRules } from '../core/types';

export const TAG_LABELS: Record<DeathTag, string> = {
  untraded: 'Untraded',
  isolated: 'Isolated',
  crossfire: 'Crossfired',
  flashed: 'Flashed (enemy)',
  team_flashed: 'Team-flashed',
  opening: 'Opening death',
  early: 'Early death',
  late: 'Late (CT, no plant)',
  moving: 'Moving',
  unused_util: 'Unused utility',
  eco_loss: 'Lost to cheaper buy',
  never_seen: 'Never saw them',
};

/**
 * What each Death Tag means, with the backend's numbers filled in. `neutral` words it for a match
 * viewed as another player.
 */
export function tagHelp(r: GameRules, neutral = false): Record<DeathTag, string> {
  const times = r.ecoRatio === 2 ? 'twice' : `${r.ecoRatio} times`;
  const you: Record<DeathTag, string> = {
    untraded: `No teammate killed your killer within ${r.tradeWindowSec} seconds`,
    isolated: `Nearest living teammate was more than ${r.isolatedDist} units away`,
    crossfire: `Damaged by 2 or more enemies in the last ${r.crossfireWindowSec} seconds`,
    flashed: `An enemy flash blinded you in the ${r.flashWindowSec} seconds before you died`,
    team_flashed: `A teammate (or your own flash) blinded you in the ${r.flashWindowSec} seconds before you died`,
    opening: 'First death of the round',
    early: `Died in the first ${r.earlySec} seconds of the round`,
    late: `CT death in the last ${r.lateRemainingSec} seconds with no bomb planted`,
    moving: `You were running (>${r.movingSpeed} u/s) while your killer stood still`,
    unused_util: `Died holding ${r.unusedUtilMin}+ grenades without throwing any that round`,
    eco_loss: `Your loadout was worth at least $${r.ecoMinValue} and more than ${times} your killer's`,
    never_seen: 'Your killer was never in your view that round before you died',
  };
  if (!neutral) return you;
  return {
    ...you,
    untraded: `No teammate killed the killer within ${r.tradeWindowSec} seconds`,
    flashed: `An enemy flash blinded the player in the ${r.flashWindowSec} seconds before the death`,
    team_flashed: `A teammate (or the player's own flash) blinded the player in the ${r.flashWindowSec} seconds before the death`,
    moving: `The player was running (>${r.movingSpeed} u/s) while the killer stood still`,
    eco_loss: `The player's loadout was worth at least $${r.ecoMinValue} and more than ${times} the killer's`,
    never_seen: "The killer was never in the player's view that round before the death",
  };
}
