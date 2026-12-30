import * as fs from 'fs';
import * as path from 'path';
import { QueryRunner, TypeORMError } from 'typeorm';
import type { Database } from './database';
import { isObject } from './checks';
import { checkDemoMeta, toDemoRow } from '../demos/demo-codec';
import { checkCoachState, CoachState, writeReview } from '../coach/coach-store';
import { ShapeError } from './errors';
import { CoachReviewRow, DemoRow, JsonImportRow, SettingsRow, SteamStateRow } from './entities';
import { saveMatch } from '../match-data/match-store';
import { MATCH_DATA_VERSION } from '../parser/constants';
import type { MatchData } from '../types';
import { DATA_DIR, readJson, START_ATTEMPTS, UnreadableFileError } from '../common/storage';
import { checkSteamState, emptyState, SteamState, writeSteamState } from '../steam/state/steam-store';
import { SECRET_KEY_SETUP_MESSAGE, SecretKeyError, secretKeyState } from '../steam/state/secret-crypto';

const LEGACY_DIR = 'legacy-json';

/** Relative paths (with '/') of the old store files in `dataDir`, temp leftovers included. */
function findFiles(dataDir: string): string[] {
  const names = (dir: string) => {
    try {
      return fs.readdirSync(path.join(dataDir, dir)).sort();
    } catch {
      return [];
    }
  };
  const found: string[] = [];
  for (const base of ['index', 'settings', 'steam']) {
    for (const ext of ['.json', '.json.tmp']) {
      if (names('').includes(base + ext)) found.push(base + ext);
    }
  }
  for (const n of names('parsed')) if (/\.json(\.tmp)?$/.test(n)) found.push(`parsed/${n}`);
  for (const n of names('reports')) if (/\.chat\.json(\.tmp)?$/.test(n)) found.push(`reports/${n}`);
  return found.filter((f) => fs.statSync(path.join(dataDir, f), { throwIfNoEntry: false })?.isFile());
}

function readStoreFile(dataDir: string, rel: string): Record<string, any> | null {
  const file = path.join(dataDir, rel);
  const json = readJson<unknown>(file, null, START_ATTEMPTS);
  if (json === null && !fs.existsSync(file)) return null;
  if (!isObject(json)) throw new UnreadableFileError(file, true);
  return json;
}

/** Moves every found file to legacy-json/, never overwriting. Returns true if all moved. */
function moveFiles(dataDir: string, files: string[]): boolean {
  let ok = true;
  for (const rel of files) {
    try {
      const from = path.join(dataDir, rel);
      let to = path.join(dataDir, LEGACY_DIR, rel);
      fs.mkdirSync(path.dirname(to), { recursive: true });
      if (fs.existsSync(to)) to += `.${Date.now()}`;
      fs.renameSync(from, to);
    } catch (e: any) {
      ok = false;
      console.warn(`Could not move ${rel} to ${LEGACY_DIR}/ (${e?.code ?? 'unknown'}).`);
    }
  }
  try {
    fs.rmdirSync(path.join(dataDir, 'parsed'));
  } catch {
    // not empty or already gone
  }
  return ok;
}

/**
 * The one-time import of the old JSON files (FR-12). Runs inside the startup lock on `runner`.
 * Never deletes: after the commit the files move to legacy-json/.
 */
export async function importJson(
  db: Database,
  runner: QueryRunner,
  dataDir: string = DATA_DIR,
): Promise<void> {
  const files = findFiles(dataDir);
  if (files.length === 0) return;

  const m = runner.manager;
  const row = await m.getRepository(JsonImportRow).findOneBy({ id: 1 });
  const leftWarning = `JSON files found in ${dataDir} but the database already has its data; they were left in place.`;

  if (row) {
    if (row.filesMovedAt) {
      console.warn(leftWarning);
      return;
    }
    await finishMove(db, runner, dataDir, files);
    return;
  }
  for (const entity of [DemoRow, SteamStateRow, SettingsRow, CoachReviewRow]) {
    if (await m.getRepository(entity as any).exists()) {
      console.warn(leftWarning);
      return;
    }
  }

  const counts = { demos: 0, parsed: 0, reviews: 0, steam: 0, settings: 0, skipped: 0 };

  await db.tx(async (t) => {
    const steamJson = readStoreFile(dataDir, 'steam.json');
    if (steamJson) {
      const secret = (steamJson.gc as any)?.refreshToken || (steamJson.fetch as any)?.authCode;
      if (secret && secretKeyState() !== 'ok') throw new SecretKeyError(SECRET_KEY_SETUP_MESSAGE);
    }
    const index = readStoreFile(dataDir, 'index.json') ?? {};
    const settings = readStoreFile(dataDir, 'settings.json');
    const chats = new Map<string, Record<string, any>>();
    for (const rel of files.filter((f) => /^reports\/[^/]+\.chat\.json$/.test(f))) {
      chats.set(rel, readStoreFile(dataDir, rel)!);
    }

    const demoIds = new Set(Object.keys(index));
    // A wrong entry aborts the whole import: it is never skipped.
    const demos = Object.entries(index).map(([id, meta]) => {
      try {
        return toDemoRow(checkDemoMeta(id, meta).meta);
      } catch (e) {
        if (!(e instanceof ShapeError)) throw e;
        throw new UnreadableFileError(path.join(dataDir, 'index.json'), true);
      }
    });
    if (demos.length) await t.em.getRepository(DemoRow).insert(demos);
    counts.demos = demos.length;

    for (const rel of files.filter((f) => /^parsed\/[^/]+\.json$/.test(f))) {
      const id = path.basename(rel, '.json');
      if (!demoIds.has(id)) {
        console.log(`Skipped ${rel}: no demo with that id`);
        counts.skipped++;
        continue;
      }
      let data: Record<string, any> | null = null;
      try {
        data = readStoreFile(dataDir, rel);
      } catch (e) {
        if (!(e instanceof UnreadableFileError) || !/damaged/.test(e.message)) throw e;
      }
      if (!data || typeof data.version !== 'number') {
        console.log(`Skipped ${rel}: the file is damaged, the demo is parsed again`);
        counts.skipped++;
        continue;
      }
      if (data.version !== MATCH_DATA_VERSION) {
        console.log(`Skipped ${rel}: stored by an older version, the demo is parsed again`);
        counts.skipped++;
        continue;
      }
      try {
        // A savepoint: a file that can't be stored leaves the rest of the import intact.
        const match = { ...data, demoId: id } as MatchData;
        await t.em.transaction((sp) => saveMatch(sp, match));
        counts.parsed++;
      } catch (e: any) {
        // Only bad data is skipped: SQLSTATE 22xxx/23xxx, or a bad shape, which has no code. Any
        // other database failure (full disk, lost connection) aborts, so the import is retried.
        const code: unknown = e?.driverError?.code ?? e?.code;
        const coded = typeof code === 'string';
        if (coded ? !/^2[23][0-9A-Z]{3}$/.test(code) : e instanceof TypeORMError) throw e;
        const suffix = coded ? ` (${code})` : '';
        console.log(`Skipped ${rel}: the file is damaged, the demo is parsed again${suffix}`);
        counts.skipped++;
      }
    }

    for (const [rel, state] of chats) {
      const id = path.basename(rel, '.chat.json');
      if (!demoIds.has(id)) {
        console.log(`Skipped ${rel}: no demo with that id`);
        counts.skipped++;
        continue;
      }
      let review: CoachState;
      try {
        review = checkCoachState(state);
      } catch (e) {
        if (!(e instanceof ShapeError)) throw e;
        throw new UnreadableFileError(path.join(dataDir, rel), true);
      }
      await writeReview(t.em, id, review);
      counts.reviews++;
    }

    if (settings) {
      await t.em.getRepository(SettingsRow).insert({
        id: 1,
        steamId: typeof settings.steamId === 'string' ? settings.steamId : null,
        name: typeof settings.name === 'string' ? settings.name : null,
      });
      counts.settings = 1;
    }
    if (steamJson) {
      let state: SteamState;
      try {
        state = checkSteamState({ ...emptyState(), ...steamJson });
      } catch (e) {
        if (!(e instanceof ShapeError)) throw e;
        throw new UnreadableFileError(path.join(dataDir, 'steam.json'), true);
      }
      await writeSteamState(t.em, state, null);
      counts.steam = 1;
    }
    await t.em.getRepository(JsonImportRow).insert({ id: 1, importedAt: new Date(), ...counts });
  }, m);

  const moved = await finishMove(db, runner, dataDir, files, false);
  const what =
    `${counts.demos} demos, ${counts.parsed} parsed matches, ${counts.reviews} reviews` +
    (counts.steam ? ', Steam state' : '') +
    (counts.settings ? ', settings' : '');
  console.log(
    `Imported ${what} from JSON; ` +
      (moved
        ? 'old files moved to data/legacy-json/'
        : 'moving the old files failed, they stay where they are and the move is retried on the next start'),
  );
}

async function finishMove(
  db: Database,
  runner: QueryRunner,
  dataDir: string,
  files: string[],
  announce = true,
): Promise<boolean> {
  const moved = moveFiles(dataDir, files);
  if (moved) {
    await db.tx(
      (t) => t.em.getRepository(JsonImportRow).update({ id: 1 }, { filesMovedAt: new Date() }),
      runner.manager,
    );
    if (announce) console.log('Moved the old JSON files to data/legacy-json/');
  }
  return moved;
}
