import { DemoMeta, MatchOverview } from '../core/types';
import { demoScore, viewedPlayer } from './viewed-player';

const match = {
  players: [
    { steamId: '1', name: 'Al', team: 'A' },
    { steamId: '2', name: 'Kim', team: 'B' },
  ],
} as MatchOverview;

describe('viewedPlayer', () => {
  it('is you when you are in the match, whatever was picked', () => {
    expect(viewedPlayer(match, '1', '2')).toMatchObject({ steamId: '1', isYou: true, possessive: 'your' });
  });

  it('is the picked player when you are not in the match', () => {
    expect(viewedPlayer(match, '9', '2')).toMatchObject({ team: 'B', name: 'Kim', possessive: "Kim's" });
  });

  it('is nobody until one is picked', () => {
    expect(viewedPlayer(match, '9', null)).toBeNull();
  });
});

describe('demoScore', () => {
  const demo = { scoreA: 13, scoreB: 8, teamA: ['1'], teamB: ['2'] } as DemoMeta;

  it("puts the player's team first", () => {
    expect(demoScore(demo, '2')).toMatchObject({ text: '8:13', result: 'L' });
  });

  it('has no result for a demo you are not in', () => {
    expect(demoScore(demo, '9')).toMatchObject({ text: '13:8', result: null });
  });

  it('is null without a score', () => {
    expect(demoScore({} as DemoMeta, '1')).toBeNull();
  });
});
