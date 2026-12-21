import { Component, ElementRef, effect, input, viewChild } from '@angular/core';
import { PlayerSnapshot } from '../types';

/**
 * Top-down freeze frame of everyone's position at the moment of a death.
 * The "map" is the area players walked on during the match (no radar image needed).
 */
@Component({
  selector: 'app-snapshot',
  template: `<canvas #c></canvas>`,
  styles: `:host { display: block; } canvas { width: 100%; height: 100%; display: block; border-radius: 8px; background: #0b0e11; }`,
})
export class SnapshotComponent {
  walkable = input.required<[number, number][]>();
  bounds = input.required<{ minX: number; maxX: number; minY: number; maxY: number }>();
  players = input.required<PlayerSnapshot[]>();
  victimId = input<string>();
  killerName = input<string>();
  victimLabel = input('YOU');
  size = input(300);

  private canvas = viewChild.required<ElementRef<HTMLCanvasElement>>('c');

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

    const b = this.bounds();
    const pad = 14;
    const span = Math.max(b.maxX - b.minX, b.maxY - b.minY) || 1;
    const scale = (px - pad * 2) / span;
    const offX = pad + ((span - (b.maxX - b.minX)) * scale) / 2;
    const offY = pad + ((span - (b.maxY - b.minY)) * scale) / 2;
    const tx = (x: number) => offX + (x - b.minX) * scale;
    const ty = (y: number) => offY + (b.maxY - y) * scale; // world Y is up

    // Map outline from walkable cells.
    const cell = Math.max(1.6, 48 * scale + 0.6);
    ctx.fillStyle = '#26303a';
    for (const [x, y] of this.walkable()) ctx.fillRect(tx(x) - cell / 2, ty(y) - cell / 2, cell, cell);

    const victim = this.victimId();
    const killer = this.killerName();
    // Dead players first, so the living draw on top.
    const ordered = [...this.players()].sort((a, b) => Number(a.alive) - Number(b.alive));
    for (const p of ordered) {
      const x = tx(p.x), y = ty(p.y);
      const color = p.side === 'CT' ? '#5b9bd5' : '#e0b44c';
      const isVictim = p.steamId === victim;
      const isKiller = p.name === killer && p.steamId !== victim;
      if (!p.alive && !isVictim) {
        ctx.strokeStyle = '#55606b';
        ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.moveTo(x - 3, y - 3); ctx.lineTo(x + 3, y + 3); ctx.moveTo(x + 3, y - 3); ctx.lineTo(x - 3, y + 3); ctx.stroke();
        continue;
      }
      // View direction.
      const a = (p.yaw * Math.PI) / 180;
      ctx.strokeStyle = color;
      ctx.globalAlpha = 0.7;
      ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + Math.cos(a) * 14, y - Math.sin(a) * 14); ctx.stroke();
      ctx.globalAlpha = 1;
      ctx.fillStyle = color;
      ctx.beginPath(); ctx.arc(x, y, isVictim || isKiller ? 5.5 : 4.5, 0, Math.PI * 2); ctx.fill();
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
        ctx.fillStyle = isVictim ? '#fff' : '#f2b8b5';
        const label = (isVictim ? this.victimLabel() : p.name).slice(0, 14);
        const w = ctx.measureText(label).width;
        ctx.fillText(label, x + 11 + w > px - 2 ? x - 11 - w : x + 11, y + 4);
      }
    }
    // Line from killer to victim.
    const v = this.players().find((p) => p.steamId === victim);
    const k = this.players().find((p) => p.name === killer && p.steamId !== victim);
    if (v && k) {
      ctx.strokeStyle = 'rgba(217,83,79,.55)';
      ctx.setLineDash([4, 4]);
      ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(tx(k.x), ty(k.y)); ctx.lineTo(tx(v.x), ty(v.y)); ctx.stroke();
      ctx.setLineDash([]);
    }
  }
}
