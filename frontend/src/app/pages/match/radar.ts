import { Signal, signal } from '@angular/core';
import { RadarView } from '../../core/types';

/** Width and height of every radar image, in image pixels. */
const RADAR_PX = 1024;

/** Radar images by URL, shared by every canvas. The value stays null while one loads and when it fails. */
const images = new Map<string, Signal<HTMLImageElement | null>>();

/**
 * The radar image of a map, or null until it has loaded (for good if it can't be loaded). It reads a
 * signal, so an effect that draws the image runs again when it arrives.
 */
export function radarImage(map: string, lower: boolean): HTMLImageElement | null {
  const url = `/api/maps/${encodeURIComponent(map)}/radar${lower ? '?level=lower' : ''}`;
  let image = images.get(url);
  if (!image) {
    const loaded = signal<HTMLImageElement | null>(null);
    const img = new Image();
    img.onload = () => loaded.set(img);
    img.src = url;
    images.set(url, (image = loaded));
  }
  return image();
}

/** World position -> pixel on a square canvas of `px` that the radar image fills. */
export function radarProjection(radar: RadarView, px: number) {
  const k = px / RADAR_PX / radar.scale;
  return {
    tx: (x: number) => (x - radar.x) * k,
    ty: (y: number) => (radar.y - y) * k, // world Y is up
  };
}

/** True when a height belongs on the radar image of the lower level. */
export const onLowerLevel = (radar: RadarView, z: number) =>
  radar.hasLower && radar.lowerBelow !== undefined && z < radar.lowerBelow;
