import type { Page } from '@playwright/test';
import type { RadarView } from '../../src/app/core/types';

export const DUST2: RadarView = { x: -2476, y: 3239, scale: 4.4, hasLower: false };
export const NUKE: RadarView = { x: -3453, y: 2887, scale: 7, lowerBelow: -495, hasLower: true };

/** The world position of pixel (px, py) of the 1024 px radar image. */
export const onRadar = (radar: RadarView, px: number, py: number) => ({
  x: radar.x + px * radar.scale,
  y: radar.y - py * radar.scale,
});

/** Answers every radar image with a plain one: red, and blue for a lower level. */
export const fakeRadarImages = (page: Page) =>
  page.route(/\/api\/maps\/\w+\/radar/, (route) => {
    const colour = route.request().url().endsWith('?level=lower') ? 'blue' : 'red';
    const body = `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024"><rect width="1024" height="1024" fill="${colour}"/></svg>`;
    return route.fulfill({ contentType: 'image/svg+xml', body });
  });
