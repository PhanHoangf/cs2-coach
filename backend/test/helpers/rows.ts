// Writes and reads rows the way the app does, for test setup and assertions.
import * as fs from 'fs';
import * as path from 'path';
import type { Database } from '../../src/db/database';
import { DIRS } from '../../src/common/storage';
import { DemoRow, SteamStateRow, ValveMatchRow } from '../../src/db/entities';
import { fromDemoRow, toDemoRow } from '../../src/demos/demo-codec';
import type { DemoMeta } from '../../src/demos/demos.service';
import { writeSteamState, type SteamState } from '../../src/steam/state/steam-store';

/** Inserts one demo. Fields that `meta` leaves out get defaults. */
export async function insertDemo(db: Database, meta: Partial<DemoMeta> & { id: string }) {
  const full: DemoMeta = {
    fileName: `${meta.id}.dem`,
    size: 1,
    uploadedAt: '2026-12-01T00:00:00.000Z',
    status: 'ready',
    ...meta,
  };
  await db.tx((t) => t.em.getRepository(DemoRow).insert(toDemoRow(full)));
}

/** Creates a stand-in `.dem` file, so that a queued demo gets as far as the parser. */
export function touchDem(id: string) {
  fs.mkdirSync(DIRS.demos, { recursive: true });
  fs.writeFileSync(path.join(DIRS.demos, `${id}.dem`), 'x');
}

export async function readDemo(db: Database, id: string): Promise<DemoMeta | null> {
  const row = await db.repo(DemoRow).findOneBy({ id });
  return row ? fromDemoRow(row) : null;
}

/** Writes `state` into an empty `steam_state`. */
export async function insertSteam(db: Database, state: SteamState) {
  await db.tx((t) => writeSteamState(t.em, state, null));
}

/** The `steam_state` row as stored (secrets encrypted) with its match rows, or null. */
export async function readSteamRow(db: Database) {
  const row = await db.repo(SteamStateRow).findOneBy({ id: 1 });
  if (!row) return null;
  const matches = await db.repo(ValveMatchRow).find({ order: { shareCode: 'ASC' } });
  return { ...row, matches };
}
