import { DemoInsight, PracticeGoal } from '../core/types';
import { currentShare, goalProgress, suggestedTarget } from './practice-goal';

/** A match on a day of December with 10 deaths, `untraded` of them with the tag. */
const match = (day: number, untraded: number, over: Partial<DemoInsight> = {}) =>
  ({
    id: `d${day}`,
    map: 'de_mirage',
    playedAt: `2026-12-${String(day).padStart(2, '0')}T12:00:00.000Z`,
    deaths: 10,
    mapData: true,
    summary: { tagCounts: { untraded, never_seen: untraded } },
    ...over,
  }) as DemoInsight;

const goal: PracticeGoal = {
  tag: 'untraded',
  targetPct: 30,
  startedAt: '2026-12-10T00:00:00.000Z',
};

describe('goalProgress', () => {
  it('splits matches at the day the goal was set, oldest first after it', () => {
    const p = goalProgress([match(13, 2), match(5, 5), match(11, 4), match(12, 3)], goal);
    expect(p.before).toEqual({ pct: 50, matches: 1 });
    expect(p.pct).toBe(30);
    expect(p.met).toBe(true);
    expect(p.matches.map((m) => [m.id, m.pct, m.hit])).toEqual([
      ['d11', 40, false],
      ['d12', 30, true],
      ['d13', 20, true],
    ]);
  });

  it('does not judge the goal on fewer than three matches', () => {
    const p = goalProgress([match(11, 0), match(12, 0)], goal);
    expect(p.pct).toBe(0);
    expect(p.met).toBeNull();
  });

  it('has nothing to say without a match since the goal', () => {
    const p = goalProgress([match(5, 5)], goal);
    expect(p).toMatchObject({ pct: null, met: null, matches: [] });
  });

  it('leaves out matches without map data for the tag that needs it', () => {
    const demos = [match(11, 6), match(12, 0, { mapData: false })];
    expect(goalProgress(demos, { ...goal, tag: 'never_seen' }).pct).toBe(60);
    expect(goalProgress(demos, goal).pct).toBe(30);
  });
});

describe('a new goal', () => {
  it('starts from the last 12 matches and suggests ten points less', () => {
    const demos = Array.from({ length: 14 }, (_, i) => match(i + 1, i < 2 ? 10 : 4));
    expect(currentShare(demos, 'untraded')).toEqual({ pct: 40, matches: 12 });
    expect(suggestedTarget(40)).toBe(30);
    expect(suggestedTarget(5)).toBe(0);
  });
});
