import { Injectable } from '@nestjs/common';
import { Database } from '../db/database';
import { PracticeGoalRow } from '../db/entities';
import type { DeathTag, PracticeGoal } from '../types';

/** One practice goal per Steam account. */
@Injectable()
export class GoalsService {
  constructor(private readonly db: Database) {}

  async get(steamId: string): Promise<PracticeGoal | null> {
    const row = await this.db.repo(PracticeGoalRow).findOneBy({ steamId });
    return row && { tag: row.tag, targetPct: row.targetPct, startedAt: row.startedAt.toISOString() };
  }

  /** Replaces the account's goal. Progress counts from now. */
  async set(steamId: string, tag: DeathTag, targetPct: number): Promise<PracticeGoal> {
    const startedAt = new Date();
    await this.db.tx(async (t) => {
      await t.em
        .getRepository(PracticeGoalRow)
        .upsert({ steamId, tag, targetPct, startedAt }, ['steamId']);
    });
    return { tag, targetPct, startedAt: startedAt.toISOString() };
  }

  async drop(steamId: string): Promise<void> {
    await this.db.tx(async (t) => {
      await t.em.getRepository(PracticeGoalRow).delete({ steamId });
    });
  }
}
