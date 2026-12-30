import { Component, ElementRef, effect, input, signal, viewChild } from '@angular/core';
import { PlayerSnapshot, RadarView } from '../../../core/types';

/** Radar images by URL, shared by every snapshot. A failed one makes the canvas fall back to the outline. */
const radarImages = new Map<string, { img: HTMLImageElement; state: 'loading' | 'ready' | 'failed' }>();

const RADAR_PX = 1024;

/**
 * Top-down freeze frame of everyone's position at the moment of a death.
 * With the radar image installed (npm run maps:setup) the map is that image; without it the map is
 * the area players walked plus the wall lines of the map mesh.
 */
@Component({
  selector: 'app-snapshot',
  templateUrl: './snapshot.component.html',
  host: { class: 'block' },
})
export class SnapshotComponent {
  walkable = input.required<[number, number][]>();
  bounds = input.required<{ minX: number; maxX: number; minY: number; maxY: number }>();
  /** Wall segments `[x1, y1, x2, y2, ...]` from the map mesh; without them only the walked area is drawn. */
  walls = input<number[] | null>(null);
  /** Map name and radar placement; with both, and the image installed, the radar image is the map. */
  map = input<string>();
  radar = input<RadarView | null>(null);
  players = input.required<PlayerSnapshot[]>();
  victimId = input<string>();
  killerName = input<string>();
  victimLabel = input('YOU');
  size = input(300);

  private canvas = viewChild.required<ElementRef<HTMLCanvasElement>>('c');
  /** Bumped when a radar image finishes loading, so the canvas redraws. */
  private imageTick = signal(0);

  constructor() {
    effect(() => this.draw());
  }

  private draw() {
    const cv = this.canvas().nativeElement;
    const px = this.size();
    const dpr = window.devicePixelRatio || 1;
    cv.width = px * dpr;
    cv.height = px * dpr;
    cv.style.height = `${px}px`;
    const ctx = cv.getContext('2d')!;
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, px, px);

    this.imageTick(); // redraw when a radar image arrives
    const victim = this.victimId();
    const killer = this.killerName();
    const players = this.players();
    const radar = this.radar();
    const victimZ = players.find((p) => p.steamId === victim)?.z;
    const lowerOf = (z: number | undefined) =>
      radar?.hasLower === true && radar.lowerBelow !== undefined && z !== undefined && z < radar.lowerBelow;
    const radarImg = radar ? this.radarImage(lowerOf(victimZ)) : null;

    let tx: (x: number) => number;
    let ty: (y: number) => number;
    if (radar && radarImg) {
      // The radar image is the map: world position -> image pixel -> canvas pixel.
      const k = px / RADAR_PX;
      tx = (x) => ((x - radar.x) / radar.scale) * k;
      ty = (y) => ((radar.y - y) / radar.scale) * k; // world Y is up
      ctx.drawImage(radarImg, 0, 0, px, px);
    } else {
      const b = this.bounds();
      const pad = 14;
      const span = Math.max(b.maxX - b.minX, b.maxY - b.minY) || 1;
      const scale = (px - pad * 2) / span;
      const offX = pad + ((span - (b.maxX - b.minX)) * scale) / 2;
      const offY = pad + ((span - (b.maxY - b.minY)) * scale) / 2;
      tx = (x) => offX + (x - b.minX) * scale;
      ty = (y) => offY + (b.maxY - y) * scale; // world Y is up
      this.drawOutline(ctx, tx, ty, scale);
    }
    const stageLower = lowerOf(victimZ);

    // Dead players first, so the living draw on top.
    const ordered = [...players].sort((a, b) => Number(a.alive) - Number(b.alive));
    for (const p of ordered) {
      const x = tx(p.x), y = ty(p.y);
      const color = p.side === 'CT' ? '#5b9bd5' : '#e0b44c';
      const isVictim = p.steamId === victim;
      const isKiller = p.name === killer && p.steamId !== victim;
      // Someone on the other level of a two-level map is faded, because the picture shows the stage's level.
      const fade = radarImg && lowerOf(p.z) !== stageLower ? 0.3 : 1;
      ctx.globalAlpha = fade;
      if (!p.alive && !isVictim) {
        ctx.strokeStyle = '#55606b';
        ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.moveTo(x - 3, y - 3); ctx.lineTo(x + 3, y + 3); ctx.moveTo(x + 3, y - 3); ctx.lineTo(x - 3, y + 3); ctx.stroke();
        continue;
      }
      // View direction.
      const a = (p.yaw * Math.PI) / 180;
      ctx.strokeStyle = color;
      ctx.globalAlpha = 0.7 * fade;
      ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + Math.cos(a) * 14, y - Math.sin(a) * 14); ctx.stroke();
      ctx.globalAlpha = fade;
      ctx.fillStyle = color;
      ctx.beginPath(); ctx.arc(x, y, isVictim || isKiller ? 5.5 : 4.5, 0, Math.PI * 2); ctx.fill();
      if (radarImg) {
        // A thin dark rim keeps the dots readable on the radar's bright floor colours.
        ctx.strokeStyle = 'rgba(10,12,16,.85)'; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.arc(x, y, isVictim || isKiller ? 5.5 : 4.5, 0, Math.PI * 2); ctx.stroke();
      }
      if (isVictim) {
        ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(x, y, 9, 0, Math.PI * 2); ctx.stroke();
      }
      if (isKiller) {
        ctx.strokeStyle = '#d9534f'; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(x, y, 9, 0, Math.PI * 2); ctx.stroke();
      }
      if (isVictim || isKiller) {
        ctx.font = '600 11px system-ui';
        const label = (isVictim ? this.victimLabel() : p.name).slice(0, 14);
        const w = ctx.measureText(label).width;
        const lx = x + 11 + w > px - 2 ? x - 11 - w : x + 11;
        if (radarImg) {
          // Text on the radar needs a backing to stay readable.
          ctx.fillStyle = 'rgba(10,12,16,.7)';
          ctx.fillRect(lx - 3, y - 7, w + 6, 16);
        }
        ctx.fillStyle = isVictim ? '#fff' : '#f2b8b5';
        ctx.fillText(label, lx, y + 4);
      }
    }
    ctx.globalAlpha = 1;
    // Line from killer to victim.
    const v = players.find((p) => p.steamId === victim);
    const k = players.find((p) => p.name === killer && p.steamId !== victim);
    if (v && k) {
      ctx.strokeStyle = 'rgba(217,83,79,.8)';
      ctx.setLineDash([4, 4]);
      ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(tx(k.x), ty(k.y)); ctx.lineTo(tx(v.x), ty(v.y)); ctx.stroke();
      ctx.setLineDash([]);
    }
  }

  /** The radar image once it has loaded, or null while it loads, if it failed, or without a map name. */
  private radarImage(lower: boolean): HTMLImageElement | null {
    const map = this.map();
    if (!map) return null;
    const url = `/api/maps/${encodeURIComponent(map)}/radar${lower ? '?level=lower' : ''}`;
    let entry = radarImages.get(url);
    if (!entry) {
      const img = new Image();
      const e: { img: HTMLImageElement; state: 'loading' | 'ready' | 'failed' } = { img, state: 'loading' };
      entry = e;
      radarImages.set(url, e);
      img.onload = () => { e.state = 'ready'; this.imageTick.update((n) => n + 1); };
      img.onerror = () => { e.state = 'failed'; this.imageTick.update((n) => n + 1); };
      img.src = url;
    }
    return entry.state === 'ready' ? entry.img : null;
  }

  /** The walked area plus the wall lines of the map mesh, used when there is no radar image. */
  private drawOutline(ctx: CanvasRenderingContext2D, tx: (x: number) => number, ty: (y: number) => number, scale: number) {
    const cell = Math.max(1.6, 48 * scale + 0.6);
    ctx.fillStyle = '#26303a';
    for (const [x, y] of this.walkable()) ctx.fillRect(tx(x) - cell / 2, ty(y) - cell / 2, cell, cell);

    // Real wall lines from the map mesh, drawn over the floor so the layout reads like a blueprint.
    const walls = this.walls();
    if (!walls?.length) return;
    ctx.strokeStyle = '#7d8b9c';
    ctx.globalAlpha = 0.75;
    ctx.lineWidth = 1;
    ctx.lineCap = 'round';
    ctx.beginPath();
    for (let i = 0; i + 3 < walls.length; i += 4) {
      ctx.moveTo(tx(walls[i]), ty(walls[i + 1]));
      ctx.lineTo(tx(walls[i + 2]), ty(walls[i + 3]));
    }
    ctx.stroke();
    ctx.globalAlpha = 1;
    ctx.lineCap = 'butt';
  }
}
