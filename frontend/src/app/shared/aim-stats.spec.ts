import { AimMetrics } from '../core/types';
import { AIM_STATS, aimCell, aimText, classRows, medianSpeed } from './aim-stats';

const metrics = {
  placement: { deg: 8.14, n: 1 },
  accuracy: { pct: 30.6, hits: 70, shots: 226 },
  counterStrafe: { pct: null, medianSpeed: 21.4, n: 5 },
} as AimMetrics;

const [placement, , accuracy, , , strafe] = AIM_STATS;

describe('aim stats', () => {
  it('writes a value with its unit, a cell without it and a dash for none', () => {
    expect(aimText(placement, placement.value(metrics))).toBe('8.1°');
    expect(aimText(accuracy, accuracy.value(metrics))).toBe('31%');
    expect(aimCell(accuracy, metrics)).toBe('31');
    expect(aimCell(strafe, metrics)).toBe('–');
  });

  it('counts the samples', () => {
    expect(placement.samples(metrics)).toBe('1 duel');
    expect(accuracy.samples(metrics, 'of')).toBe('70 of 226 shots');
    expect(medianSpeed(strafe, metrics)).toBe('median 21 u/s');
    expect(medianSpeed(accuracy, metrics)).toBeNull();
  });

  it('lists only the weapon classes with data, rifles first', () => {
    expect(classRows({ pistol: metrics, rifle: metrics }).map((r) => r.label)).toEqual([
      'Rifle',
      'Pistol',
    ]);
  });
});
