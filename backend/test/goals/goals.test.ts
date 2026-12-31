import '../helpers/temp-data-dir';
import { resetDb, testDb } from '../helpers/temp-database';
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { createValidationPipe } from '../../src/common/validation';
import { SetGoalDto } from '../../src/goals/dto/set-goal.dto';
import { GoalsService } from '../../src/goals/goals.service';

const ME = '76561198000000001';
const OTHER = '76561198000000002';

beforeEach(resetDb);

test('goals: a set goal is read back, and only by its own account', async () => {
  const goals = new GoalsService(await testDb());
  assert.equal(await goals.get(ME), null);
  const saved = await goals.set(ME, 'untraded', 30);
  assert.deepEqual(await goals.get(ME), saved);
  assert.equal(await goals.get(OTHER), null);
});

test('goals: setting again replaces the goal, and dropping removes it', async () => {
  const goals = new GoalsService(await testDb());
  await goals.set(ME, 'untraded', 30);
  const next = await goals.set(ME, 'isolated', 15);
  assert.deepEqual(await goals.get(ME), next);
  await goals.drop(ME);
  assert.equal(await goals.get(ME), null);
});

test('goals: an unknown tag or a target outside 0 to 100 is refused', async () => {
  const pipe = createValidationPipe();
  const check = (body: object) => pipe.transform(body, { type: 'body', metatype: SetGoalDto });
  await check({ tag: 'untraded', targetPct: 30 });
  for (const body of [
    { tag: 'nope', targetPct: 30 },
    { tag: 'untraded', targetPct: 101 },
    { tag: 'untraded', targetPct: 2.5 },
    { tag: 'untraded' },
  ]) {
    await assert.rejects(check(body));
  }
});
