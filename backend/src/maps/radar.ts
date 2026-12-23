import * as fs from 'fs';
import * as path from 'path';

/**
 * Valve's overview values for each radar image: the world position of the image's top-left corner
 * (`x`, `y`) and the world units per image pixel (`scale`), for the 1024 px radar images of awpy-data.
 * `lowerBelow` is the height under which the `_lower` image applies on maps with two levels.
 */
export interface RadarInfo {
  x: number;
  y: number;
  scale: number;
  lowerBelow?: number;
}

export const RADAR_INFO: Record<string, RadarInfo> = {
  ar_baggage: { x: -1316, y: 1288, scale: 2.539062, lowerBelow: -5 },
  ar_shoots: { x: -1368, y: 1952, scale: 2.6875 },
  ar_shoots_night: { x: -1368, y: 1952, scale: 2.6875 },
  cs_italy: { x: -2647, y: 2592, scale: 4.6 },
  cs_office: { x: -1838, y: 1858, scale: 4.1 },
  de_ancient: { x: -2953, y: 2164, scale: 5 },
  de_ancient_night: { x: -2953, y: 2164, scale: 5 },
  de_anubis: { x: -2796, y: 3328, scale: 5.22 },
  de_cache: { x: -2000, y: 3250, scale: 5.5 },
  de_cbble: { x: -3615, y: 2712, scale: 4.724792 },
  de_dust2: { x: -2476, y: 3239, scale: 4.4 },
  de_inferno: { x: -2087, y: 3870, scale: 4.9 },
  de_mirage: { x: -3230, y: 1713, scale: 5 },
  de_nuke: { x: -3453, y: 2887, scale: 7, lowerBelow: -495 },
  de_overpass: { x: -4831, y: 1781, scale: 5.2 },
  de_train: { x: -2308, y: 2078, scale: 4.082077, lowerBelow: -50 },
  de_vertigo: { x: -3168, y: 1762, scale: 4, lowerBelow: 11700 },
};

const MAP_NAME = /^[a-z0-9_]+$/;

/** Path of a map's radar image, or null for a name that is not a plain map name. */
export function radarPath(mapsDir: string, map: string, lower = false): string | null {
  if (!MAP_NAME.test(map)) return null;
  return path.join(mapsDir, 'radars', `${map}${lower ? '_lower' : ''}.png`);
}

export interface RadarView extends RadarInfo {
  /** True when the installed images include the lower level. */
  hasLower: boolean;
}

/** What the page needs to draw a map's radar, or null when the map has no known values or no image installed. */
export function radarView(mapsDir: string, map: string): RadarView | null {
  const info = RADAR_INFO[map];
  const main = radarPath(mapsDir, map);
  if (!info || !main || !fs.existsSync(main)) return null;
  const lower = info.lowerBelow !== undefined ? radarPath(mapsDir, map, true) : null;
  return { ...info, hasLower: !!lower && fs.existsSync(lower) };
}
