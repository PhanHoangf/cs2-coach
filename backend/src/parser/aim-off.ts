import { DUCK_THRESHOLD, EYE_Z, EYE_Z_DUCKED, TARGET_POINTS } from './constants';
import type { Row } from './demo-source';

const CHEST = TARGET_POINTS[1];

const ducked = (r: Row) => Number(r.duck_amount) > DUCK_THRESHOLD;

/**
 * Degrees between where the shooter looked (pitch positive = down) and the upper chest of the closest
 * of these enemies. Null when there is no enemy to measure to.
 */
export function aimOffDeg(shooter: Row, enemies: Row[]): number | null {
  const pitch = (Number(shooter.pitch) * Math.PI) / 180;
  const yaw = (Number(shooter.yaw) * Math.PI) / 180;
  const look = [Math.cos(pitch) * Math.cos(yaw), Math.cos(pitch) * Math.sin(yaw), -Math.sin(pitch)];
  const eye = Number(shooter.Z) + (ducked(shooter) ? EYE_Z_DUCKED : EYE_Z);

  let best: number | null = null;
  for (const enemy of enemies) {
    const to = [
      Number(enemy.X) - Number(shooter.X),
      Number(enemy.Y) - Number(shooter.Y),
      Number(enemy.Z) + CHEST.z[ducked(enemy) ? 1 : 0] - eye,
    ];
    const dot = (look[0] * to[0] + look[1] * to[1] + look[2] * to[2]) / Math.hypot(...to);
    const deg = (Math.acos(Math.min(1, Math.max(-1, dot))) * 180) / Math.PI;
    if (Number.isFinite(deg) && (best === null || deg < best)) best = deg;
  }
  return best;
}
