import { RadarLayer } from '../radar-canvas/radar-canvas.component';

type Rgb = [number, number, number];

/** Little time to much. */
const RAMP: Rgb[] = [
  [124, 45, 18],
  [234, 88, 12],
  [251, 146, 60],
  [253, 230, 138],
  [255, 251, 235],
];
export const HEAT_LEGEND = `linear-gradient(90deg, ${RAMP.map((c) => `rgb(${c})`).join(', ')})`;

/** The heat is computed at this size whatever the canvas size, because it is a blur that scales well. */
const HEAT_PX = 320;
/** One sample spreads over a circle about as wide as a second of running, so a path reads as a line. */
const RADIUS = 13;
const SIGMA = 5;
/** Share of the coloured pixels at the top of the ramp, so one camped corner doesn't dim the rest. */
const FULL_HEAT_SHARE = 0.01;

/** A layer coloured by how many of the points lie close together. */
export function heatLayer(points: { x: number; y: number }[]): RadarLayer {
  return {
    px: HEAT_PX,
    draw: (at) => {
      const layer = document.createElement('canvas');
      layer.width = layer.height = HEAT_PX;
      const ctx = layer.getContext('2d')!;
      const pixels = ctx.createImageData(HEAT_PX, HEAT_PX);
      paint(density(points.map(at)), pixels.data);
      ctx.putImageData(pixels, 0, 0);
      return layer;
    },
  };
}

/** Summed over all points, the closeness of each pixel to a point: 1 on it, 0 beyond `RADIUS`. */
function density(points: [number, number][]): Float32Array {
  const sums = new Float32Array(HEAT_PX * HEAT_PX);
  for (const [px, py] of points) {
    const cx = Math.round(px);
    const cy = Math.round(py);
    for (let y = Math.max(0, cy - RADIUS); y <= Math.min(HEAT_PX - 1, cy + RADIUS); y++) {
      for (let x = Math.max(0, cx - RADIUS); x <= Math.min(HEAT_PX - 1, cx + RADIUS); x++) {
        const d2 = (x - cx) ** 2 + (y - cy) ** 2;
        if (d2 <= RADIUS ** 2) sums[y * HEAT_PX + x] += Math.exp(-d2 / (2 * SIGMA ** 2));
      }
    }
  }
  return sums;
}

function paint(sums: Float32Array, rgba: Uint8ClampedArray) {
  const warm = sums.filter((v) => v > 0).sort();
  const full = warm[Math.floor(warm.length * (1 - FULL_HEAT_SHARE))];
  sums.forEach((v, i) => {
    if (!v) return;
    // The square root lifts the paths walked once above the darkness of the radar.
    const heat = Math.sqrt(Math.min(1, v / full));
    rgba.set([...rampColour(heat), Math.min(1, heat * 2) * 220], i * 4);
  });
}

/** The colour at `t` (0 to 1) along the ramp. */
function rampColour(t: number): Rgb {
  const pos = t * (RAMP.length - 1);
  const i = Math.min(RAMP.length - 2, Math.floor(pos));
  const mix = (c: 0 | 1 | 2) => RAMP[i][c] + (RAMP[i + 1][c] - RAMP[i][c]) * (pos - i);
  return [mix(0), mix(1), mix(2)];
}
