import { GameRules } from '../core/types';
import { tagHelp } from './death-tags';

const rules = {
  tradeWindowSec: 7,
  ecoRatio: 3,
  ecoMinValue: 2500,
} as GameRules;

describe('tagHelp', () => {
  it('fills in the numbers it is given', () => {
    expect(tagHelp(rules).untraded).toBe('No teammate killed your killer within 7 seconds');
    expect(tagHelp(rules).eco_loss).toContain('at least $2500 and more than 3 times');
  });

  it('has a wording without "you" for another player', () => {
    expect(tagHelp(rules, true).untraded).toBe('No teammate killed the killer within 7 seconds');
  });
});
