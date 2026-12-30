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
import { RadarView } from '../../../core/types';
import { radarImage, radarProjection } from '../radar';

/** A dot at a world position, in any CSS colour. */
export interface RadarDot {
  x: number;
  y: number;
  colour: string;
}

/** A picture between the radar and the dots, `px` wide. `at` turns a world position into a pixel of it. */
export interface RadarLayer {
  px: number;
  draw: (at: (p: { x: number; y: number }) => [number, number]) => HTMLCanvasElement;
}

const DOT_PX = 2.8;

/** A map's radar with dots, a layer or both on it. It fills its container's width. */
@Component({
  selector: 'app-radar-canvas',
  templateUrl: './radar-canvas.component.html',
  host: { class: 'block min-w-0', '(window:resize)': 'measure()' },
})
export class RadarCanvasComponent {
  map = input.required<string>();
  radar = input.required<RadarView>();
  lower = input.required<boolean>();
  dots = input<RadarDot[]>([]);
  /** What the picture shows, for a screen reader. */
  label = input.required<string>();
  layer = input<RadarLayer | null>(null);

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
    const dots = this.dots();
    const layer = this.layer();
    const image = radarImage(this.map(), this.lower());
    const at = (size: number) => {
      const { tx, ty } = radarProjection(this.radar(), size);
      return (p: { x: number; y: number }): [number, number] => [tx(p.x), ty(p.y)];
    };
    if (!px) return;

    const cv = this.canvas().nativeElement;
    cv.width = cv.height = px;
    const ctx = cv.getContext('2d')!;
    if (image) {
      ctx.drawImage(image, 0, 0, px, px);
      // Dimmed, so what is drawn on it stands out from the radar's own colours.
      ctx.fillStyle = 'rgba(8,8,10,.45)';
      ctx.fillRect(0, 0, px, px);
    }
    if (layer) ctx.drawImage(layer.draw(at(layer.px)), 0, 0, px, px);

    ctx.strokeStyle = 'rgba(10,12,16,.9)';
    ctx.lineWidth = 1.5 * devicePixelRatio;
    const toPixel = at(px);
    for (const dot of dots) {
      const [x, y] = toPixel(dot);
      ctx.fillStyle = dot.colour;
      ctx.beginPath();
      ctx.arc(x, y, DOT_PX * devicePixelRatio, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
  }
}
