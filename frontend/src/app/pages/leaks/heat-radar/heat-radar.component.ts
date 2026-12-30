import {
  afterNextRender,
  Component,
  DestroyRef,
  effect,
  ElementRef,
  inject,
  input,
  signal,
  viewChild,
} from '@angular/core';
import { DeathSpot, RadarView } from '../../../core/types';
import { radarImage, radarProjection } from '../../../shared/radar';

type Rgb = [number, number, number];

/** Few deaths to many. */
const RAMP: Rgb[] = [
  [124, 45, 18],
  [234, 88, 12],
  [251, 146, 60],
  [253, 230, 138],
  [255, 251, 235],
];

/** The heat is computed at this size whatever the canvas size, because it is a blur that scales well. */
const HEAT_PX = 640;
const HEAT_RADIUS = 30;
/** Opacity one death adds at its centre. */
const HEAT_PER_DEATH = 0.34;
/** The top of the ramp needs at least this many deaths on one point, so a lone death never looks like a hot spot. */
const FULL_HEAT_DEATHS = 3;
const DOT_PX = 2.8;

/** A map's radar with the density of the deaths on it, and a dot per death. It fills its container's width. */
@Component({
  selector: 'app-heat-radar',
  templateUrl: './heat-radar.component.html',
  host: { class: 'block min-w-0', '(window:resize)': 'measure()' },
})
export class HeatRadarComponent {
  map = input.required<string>();
  radar = input.required<RadarView>();
  lower = input.required<boolean>();
  spots = input.required<DeathSpot[]>();
  /** What the picture shows, for a screen reader. */
  label = input.required<string>();

  protected legend = `linear-gradient(90deg, ${RAMP.map((c) => `rgb(${c})`).join(', ')})`;
  private canvas = viewChild.required<ElementRef<HTMLCanvasElement>>('c');
  /** Canvas width in device pixels, so the picture is sharp on any screen and at any zoom. */
  private devicePx = signal(0);

  constructor() {
    const observer = new ResizeObserver(() => this.measure());
    afterNextRender(() => observer.observe(this.canvas().nativeElement));
    inject(DestroyRef).onDestroy(() => observer.disconnect());
    effect(() => this.draw());
  }

  protected measure() {
    this.devicePx.set(Math.round(this.canvas().nativeElement.clientWidth * devicePixelRatio));
  }

  private draw() {
    const px = this.devicePx();
    const spots = this.spots();
    const image = radarImage(this.map(), this.lower());
    const at = (size: number) => {
      const { tx, ty } = radarProjection(this.radar(), size);
      return spots.map((s): [number, number] => [tx(s.x), ty(s.y)]);
    };
    if (!px) return;

    const cv = this.canvas().nativeElement;
    cv.width = cv.height = px;
    const ctx = cv.getContext('2d')!;
    if (image) {
      ctx.drawImage(image, 0, 0, px, px);
      // Dimmed, so the heat stands out from the radar's own colours.
      ctx.fillStyle = 'rgba(8,8,10,.45)';
      ctx.fillRect(0, 0, px, px);
    }
    if (spots.length) ctx.drawImage(heatLayer(at(HEAT_PX)), 0, 0, px, px);

    ctx.fillStyle = '#fff';
    ctx.strokeStyle = 'rgba(10,12,16,.9)';
    ctx.lineWidth = 1.5 * devicePixelRatio;
    for (const [x, y] of at(px)) {
      ctx.beginPath();
      ctx.arc(x, y, DOT_PX * devicePixelRatio, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
  }
}

/** A transparent layer coloured by how many of the points lie close together. */
function heatLayer(points: [number, number][]): HTMLCanvasElement {
  const layer = document.createElement('canvas');
  layer.width = layer.height = HEAT_PX;
  const ctx = layer.getContext('2d', { willReadFrequently: true })!;
  // Overlapping blurs add up in the alpha channel. That sum is the density.
  for (const [x, y] of points) {
    const blur = ctx.createRadialGradient(x, y, 0, x, y, HEAT_RADIUS);
    blur.addColorStop(0, `rgba(0,0,0,${HEAT_PER_DEATH})`);
    blur.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = blur;
    ctx.fillRect(x - HEAT_RADIUS, y - HEAT_RADIUS, 2 * HEAT_RADIUS, 2 * HEAT_RADIUS);
  }

  const pixels = ctx.getImageData(0, 0, HEAT_PX, HEAT_PX);
  const d = pixels.data;
  let hottest = 255 * (1 - (1 - HEAT_PER_DEATH) ** FULL_HEAT_DEATHS);
  for (let i = 3; i < d.length; i += 4) hottest = Math.max(hottest, d[i]);
  for (let i = 0; i < d.length; i += 4) {
    if (!d[i + 3]) continue;
    const heat = d[i + 3] / hottest;
    const [r, g, b] = rampColour(heat);
    d[i] = r;
    d[i + 1] = g;
    d[i + 2] = b;
    d[i + 3] = Math.min(1, heat * 2.2) * 220;
  }
  ctx.putImageData(pixels, 0, 0);
  return layer;
}

/** The colour at `t` (0 to 1) along the ramp. */
function rampColour(t: number): Rgb {
  const pos = t * (RAMP.length - 1);
  const i = Math.min(RAMP.length - 2, Math.floor(pos));
  const mix = (c: 0 | 1 | 2) => RAMP[i][c] + (RAMP[i + 1][c] - RAMP[i][c]) * (pos - i);
  return [mix(0), mix(1), mix(2)];
}
