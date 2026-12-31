export const MATCH_DATA_VERSION = 10;

// Every constant in this file changes parser output: changing one needs a MATCH_DATA_VERSION bump.
/** Tick step of the visibility sampling. */
export const VIS_STEP = 2;

/** Seconds between two samples of where the players are. One second must be a multiple of it, and it a whole number of ticks. */
export const POSITION_STEP_SEC = 0.25;

/** Line-of-sight ticks less than this many seconds apart are merged into one span. */
export const LOS_MERGE_SEC = 0.25;
/** Half-width of the field of view, in degrees of yaw. */
export const FOV_HALF_YAW_DEG = 53;
/** Half-height of the field of view, in degrees of pitch. */
export const FOV_HALF_PITCH_DEG = 37;

/** Eye height above the origin, standing and ducked. */
export const EYE_Z = 64;
export const EYE_Z_DUCKED = 46;
/** `duck_amount` above this counts as ducked. */
export const DUCK_THRESHOLD = 0.5;

export interface TargetPoint {
  /** Height above the origin when standing and when ducked. */
  z: [number, number];
  /** Offset along the target's yaw (forward) and to its right, in units. */
  fwd: number;
  right: number;
}

/**
 * Points on a target that can be seen, head first. The head sits at the eye height (EYE_Z). The
 * first five are the body, the last is the gun. Feet are at 12 because decimated meshes can lift
 * floors by up to 8 units.
 */
export const TARGET_POINTS: readonly TargetPoint[] = [
  { z: [EYE_Z, EYE_Z_DUCKED], fwd: 0, right: 0 }, // head
  { z: [52, 38], fwd: 0, right: 0 }, // upper chest
  { z: [38, 28], fwd: 0, right: 0 }, // pelvis
  { z: [12, 12], fwd: 0, right: -9 }, // left foot
  { z: [12, 12], fwd: 0, right: 9 }, // right foot
  { z: [56, 40], fwd: 30, right: 6 }, // gun
];

/** Smoke cloud radius and the height of its centre above the detonation point. */
export const SMOKE_RADIUS = 144;
export const SMOKE_Z_OFFSET = 40;
/** A smoke with no matching expiry event lasts this long. */
export const SMOKE_MAX_SEC = 22;
