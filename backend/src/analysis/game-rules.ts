import { GameRules } from '../types';
import { AIM } from './aim';
import { THRESHOLDS } from './death-tags';

/**
 * Buy sizes by equipment value at the start of a round, in dollars. The match pages and the coach
 * draw the full buy line in different places.
 */
export const BUY = {
  forceBuyMin: 1500,
  /** The match pages: one player's buy, and the Economy table's team average. */
  fullBuyMin: 4000,
  /** The coach digest's team average. */
  coachTeamFullBuyMin: 3500,
};

/** Every rule the frontend words or applies. It is sent with the data that needs it. */
export const GAME_RULES: GameRules = { ...THRESHOLDS, ...BUY, minSamples: AIM.minSamples };
