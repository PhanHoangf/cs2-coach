import { DeathSummary } from '../core/types';
import { verdict } from './verdict';

const summary = (over: Partial<DeathSummary>): DeathSummary => ({
  totalDeaths: 4,
  tagCounts: { untraded: 3, isolated: 1 } as DeathSummary['tagCounts'],
  byPlace: [],
  bySide: { T: 3, CT: 1 },
  byTime: [],
  ...over,
});

describe('verdict', () => {
  it('names the most common bad tag, the runner-up and the weaker side', () => {
    expect(verdict(summary({}))).toMatchObject({
      tag: 'untraded',
      count: 3,
      headline: '3 of 4 deaths went untraded',
      second: 'Another 1 happened far from teammates',
      where: 'Mostly on T side (3 of 4).',
    });
  });

  it('can lead with deaths to an enemy who was never seen', () => {
    const tagCounts = { untraded: 1, never_seen: 2 } as DeathSummary['tagCounts'];
    expect(verdict(summary({ tagCounts }))).toMatchObject({
      tag: 'never_seen',
      headline: '2 of 4 deaths came from an unseen enemy',
    });
  });

  it('says nothing without deaths', () => {
    expect(verdict(summary({ totalDeaths: 0 }))).toBeNull();
  });
});

describe('verdict places', () => {
  it('never names an unknown place', () => {
    const byPlace = [
      { place: 'Unknown', deaths: 3 },
      { place: 'Jungle', deaths: 1 },
    ];
    expect(verdict(summary({ byPlace }))?.where).toContain('Most often at Jungle (1)');
  });
});
