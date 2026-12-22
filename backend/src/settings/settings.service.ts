import { Injectable } from '@nestjs/common';
import type { Database, Tx } from '../db/database';
import { SettingsRow } from '../db/entities';

export interface Settings {
  steamId: string | null;
  name: string | null;
}

@Injectable()
export class SettingsService {
  private constructor(
    private readonly db: Database,
    private current: Settings,
  ) {}

  static async open(db: Database): Promise<SettingsService> {
    const row = await db.repo(SettingsRow).findOneBy({ id: 1 });
    return new SettingsService(db, { steamId: row?.steamId ?? null, name: row?.name ?? null });
  }

  get(): Settings {
    return { ...this.current };
  }

  /** Writes inside the caller's transaction. The cached value changes only after the commit. */
  async write(t: Tx, s: Partial<Settings>): Promise<Settings> {
    const next = { ...this.current, ...s };
    await t.em
      .getRepository(SettingsRow)
      .upsert({ id: 1, steamId: next.steamId, name: next.name }, ['id']);
    t.afterCommit(() => {
      this.current = next;
    });
    return { ...next };
  }

  set(s: Partial<Settings>): Promise<Settings> {
    return this.db.tx((t) => this.write(t, s));
  }
}
