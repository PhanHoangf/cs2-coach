import {
  DataSource,
  DataSourceOptions,
  MigrationInterface,
  QueryRunner,
  Table,
  TableColumn,
  TableColumnOptions,
  TableForeignKey,
} from 'typeorm';
import { StartupError } from '../errors';

/**
 * A query builder on the migration's runner that knows no entities. With the app's own data source,
 * TypeORM would map a table name to today's entity, which this frozen migration must not depend on.
 * The data source is never initialized, so it opens no connection of its own.
 */
function tableQuery(runner: QueryRunner) {
  const options = { ...runner.dataSource.options, entities: [], migrations: [] };
  return new DataSource(options as DataSourceOptions).createQueryBuilder(runner);
}

/** Names the place of a value that can't be converted. Never includes the value. */
function shapeError(table: string, id: string, field: string): StartupError {
  return new StartupError(
    `Could not convert the stored data: table ${table}, row ${id}, field ${field} has an ` +
      'unexpected value. Fix or delete that row (README "Upgrading"), then start again.',
  );
}

/** Logs the names of unknown keys that the conversion leaves behind, never their values. */
function warnDropped(table: string, id: string, keys: string[]): void {
  console.warn(
    `Dropped unknown keys while converting table ${table}, row ${id}: ${keys.join(', ')}`,
  );
}

// ---- step 1: demos. A frozen copy of the enum values and of demos/demo-codec.ts. ----

const DEMO_STATUS = ['queued', 'parsing', 'ready', 'error'];
const DEMO_SOURCE = ['upload', 'valve'];

/** All nullable while they are filled. */
const DEMO_COLUMNS: TableColumnOptions[] = [
  { name: 'file_name', type: 'text' },
  { name: 'size', type: 'bigint' },
  { name: 'uploaded_at', type: 'timestamptz' },
  { name: 'status', type: 'enum', enum: DEMO_STATUS, enumName: 'demo_status' },
  { name: 'error', type: 'text' },
  { name: 'parse_ms', type: 'integer' },
  { name: 'map', type: 'text' },
  { name: 'rounds', type: 'integer' },
  { name: 'score_a', type: 'integer' },
  { name: 'score_b', type: 'integer' },
  { name: 'team_a', type: 'text', isArray: true },
  { name: 'team_b', type: 'text', isArray: true },
  { name: 'source', type: 'enum', enum: DEMO_SOURCE, enumName: 'demo_source' },
  { name: 'share_code', type: 'text' },
  { name: 'played_at', type: 'timestamptz' },
  { name: 'rank_type', type: 'integer' },
];
const DEMO_NOT_NULL = ['file_name', 'size', 'uploaded_at', 'status'];

type Check = (v: unknown) => boolean;

const isObject = (v: unknown): v is Record<string, any> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

const isString: Check = (v) => typeof v === 'string';
const isInteger: Check = (v) => Number.isSafeInteger(v);
const isDate: Check = (v) => typeof v === 'string' && !Number.isNaN(Date.parse(v));
const isStrings: Check = (v) => Array.isArray(v) && v.every(isString);
const isOneOf =
  (values: unknown[]): Check =>
  (v) =>
    values.includes(v);

const toDate = (v: string | undefined) => (v === undefined ? null : new Date(v));

/** The column values of one stored `meta`, plus the keys that have no column. */
function convertDemo(id: string, v: unknown): { values: object; dropped: string[] } {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) {
    throw shapeError('demos', id, 'meta');
  }
  const source = v as Record<string, unknown>;
  const known = new Set<string>();
  const field = (key: string, check: Check, required = false): any => {
    known.add(key);
    const value = source[key];
    if (value === undefined && !required) return undefined;
    if (!check(value)) throw shapeError('demos', id, key);
    return value;
  };

  field('id', (x) => x === id, true);
  const values = {
    file_name: field('fileName', isString, true),
    size: field('size', (x) => isInteger(x) && (x as number) >= 0, true),
    uploaded_at: toDate(field('uploadedAt', isDate, true)),
    status: field('status', isOneOf(DEMO_STATUS), true),
    error: field('error', isString) ?? null,
    parse_ms: field('parseMs', isInteger) ?? null,
    map: field('map', isString) ?? null,
    rounds: field('rounds', isInteger) ?? null,
    score_a: field('scoreA', isInteger) ?? null,
    score_b: field('scoreB', isInteger) ?? null,
    team_a: field('teamA', isStrings) ?? null,
    team_b: field('teamB', isStrings) ?? null,
    source: field('source', isOneOf(DEMO_SOURCE)) ?? null,
    share_code: field('shareCode', isString) ?? null,
    played_at: toDate(field('playedAt', isDate)),
    rank_type: field('rankType', isInteger) ?? null,
  };
  return { values, dropped: Object.keys(source).filter((k) => !known.has(k)) };
}

async function upDemos(runner: QueryRunner): Promise<void> {
  for (const column of DEMO_COLUMNS) {
    await runner.addColumn('demos', new TableColumn({ ...column, isNullable: true }));
  }

  const rows: Array<{ id: string; meta: unknown }> = await tableQuery(runner)
    .select(['d.id AS id', 'd.meta AS meta'])
    .from('demos', 'd')
    .getRawMany();
  for (const row of rows) {
    const { values, dropped } = convertDemo(row.id, row.meta);
    if (dropped.length) warnDropped('demos', row.id, dropped);
    await tableQuery(runner)
      .update('demos')
      .set(values)
      .where('id = :id', { id: row.id })
      .execute();
  }

  for (const name of DEMO_NOT_NULL) {
    const table = (await runner.getTable('demos'))!;
    const column = table.findColumnByName(name)!;
    const required = column.clone();
    required.isNullable = false;
    await runner.changeColumn(table, column, required);
  }
  await runner.dropColumn('demos', 'meta');
}

async function downDemos(runner: QueryRunner): Promise<void> {
  for (const column of DEMO_COLUMNS) await runner.dropColumn('demos', column.name);
}

// ---- step 2: Steam. A frozen copy of the enum values and of checkSteamState in steam-store.ts. ----

const VALVE_MATCH_STATUS = [
  'pending',
  'available',
  'queued',
  'downloading',
  'added',
  'expired',
  'skipped',
  'failed',
];
const VALVE_MODE = ['premier', 'competitive', 'wingman', 'other'];

/** The columns that step 2 adds. All are nullable. */
const STEAM_COLUMNS: TableColumnOptions[] = [
  { name: 'identity_steam_id', type: 'text' },
  { name: 'identity_name', type: 'text' },
  { name: 'identity_signed_in_at', type: 'timestamptz' },
  { name: 'gc_connected_at', type: 'timestamptz' },
  { name: 'gc_logon_id', type: 'bigint' },
  { name: 'latest_share_code', type: 'text' },
  { name: 'last_check_at', type: 'timestamptz' },
  { name: 'last_error', type: 'text' },
  { name: 'list_owner', type: 'text' },
];

const isIntegers: Check = (v) => Array.isArray(v) && v.every(isInteger);

/** One stored match as column values. An absent or null optional field gives null. */
function convertMatch(shareCode: string, v: unknown): { values: object; dropped: string[] } {
  if (!isObject(v)) throw shapeError('valve_matches', shareCode, 'matches');
  const known = new Set<string>();
  const field = (key: string, check: Check, required = false): any => {
    known.add(key);
    const value = v[key] ?? null;
    if ((value !== null || required) && !check(value)) {
      throw shapeError('valve_matches', shareCode, key);
    }
    return value;
  };
  const date = (key: string, required = false) => {
    const value = field(key, isDate, required);
    return value === null ? null : new Date(value);
  };

  const values = {
    share_code: field('shareCode', (x) => x === shareCode, true),
    steam_state_id: 1,
    match_id: field('matchId', isString, true),
    found_at: date('foundAt', true),
    status: field('status', isOneOf(VALVE_MATCH_STATUS), true),
    played_at: date('playedAt'),
    game_type: field('gameType', isInteger),
    rank_types: field('rankTypes', isIntegers),
    player_count: field('playerCount', isInteger),
    mode: field('mode', isOneOf(VALVE_MODE)),
    demo_url: field('demoUrl', isString),
    demo_id: field('demoId', isString),
    error: field('error', isString),
  };
  return { values, dropped: Object.keys(v).filter((k) => !known.has(k)) };
}

/** The column values of the stored `state`, without its matches. */
function convertSteam(v: unknown) {
  const check = (ok: boolean, field: string) => {
    if (!ok) throw shapeError('steam_state', '1', field);
  };
  const dropped: string[] = [];
  const object = (value: unknown, field: string, keys: string[]): Record<string, any> => {
    check(isObject(value), field);
    const source = value as Record<string, any>;
    const prefix = field === 'state' ? '' : `${field}.`;
    for (const k of Object.keys(source)) if (!keys.includes(k)) dropped.push(prefix + k);
    return source;
  };
  const value = (x: unknown, ok: Check, field: string): any => {
    check(ok(x), field);
    return x;
  };
  const optional = (x: unknown, ok: Check, field: string): any =>
    x === undefined || x === null ? null : value(x, ok, field);
  const date = (x: string | null) => (x === null ? null : new Date(x));

  const top = ['identity', 'gc', 'fetch', 'lastCheckAt', 'lastError', 'matches', 'listOwner'];
  const s = object(v, 'state', top);
  const identity =
    s.identity == null ? null : object(s.identity, 'identity', ['steamId', 'name', 'signedInAt']);
  // The row holds no plaintext secrets: the CHECK that is dropped below saw to that.
  const gc = s.gc == null ? null : object(s.gc, 'gc', ['connectedAt', 'logonId']);
  const fetch = object(s.fetch, 'fetch', ['latestShareCode']);
  check(isObject(s.matches), 'matches');

  const values = {
    identity_steam_id: identity && value(identity.steamId, isString, 'identity.steamId'),
    identity_name: identity && value(identity.name, isString, 'identity.name'),
    identity_signed_in_at:
      identity && date(value(identity.signedInAt, isDate, 'identity.signedInAt')),
    gc_connected_at: gc && date(value(gc.connectedAt, isDate, 'gc.connectedAt')),
    gc_logon_id: gc && value(gc.logonId, isInteger, 'gc.logonId'),
    latest_share_code: optional(fetch.latestShareCode, isString, 'fetch.latestShareCode'),
    last_check_at: date(optional(s.lastCheckAt, isDate, 'lastCheckAt')),
    last_error: optional(s.lastError, isString, 'lastError'),
    list_owner: optional(s.listOwner, isString, 'listOwner'),
  };
  return { values, matches: s.matches as Record<string, unknown>, dropped };
}

async function createValveMatches(runner: QueryRunner): Promise<void> {
  const optional = (name: string, type: string) => ({ name, type, isNullable: true });
  await runner.createTable(
    new Table({
      name: 'valve_matches',
      columns: [
        { name: 'share_code', type: 'text', isPrimary: true },
        { name: 'steam_state_id', type: 'smallint', default: 1 },
        { name: 'match_id', type: 'text' },
        { name: 'found_at', type: 'timestamptz' },
        { name: 'status', type: 'enum', enum: VALVE_MATCH_STATUS, enumName: 'valve_match_status' },
        optional('played_at', 'timestamptz'),
        optional('game_type', 'integer'),
        { ...optional('rank_types', 'integer'), isArray: true },
        optional('player_count', 'integer'),
        { ...optional('mode', 'enum'), enum: VALVE_MODE, enumName: 'valve_mode' },
        optional('demo_url', 'text'),
        optional('demo_id', 'text'),
        optional('error', 'text'),
        { name: 'updated_at', type: 'timestamptz', default: 'now()' },
      ],
    }),
  );
  await runner.createForeignKey(
    'valve_matches',
    new TableForeignKey({
      columnNames: ['steam_state_id'],
      referencedTableName: 'steam_state',
      referencedColumnNames: ['id'],
      onDelete: 'CASCADE',
    }),
  );
}

async function upSteam(runner: QueryRunner): Promise<void> {
  for (const column of STEAM_COLUMNS) {
    await runner.addColumn('steam_state', new TableColumn({ ...column, isNullable: true }));
  }
  await createValveMatches(runner);

  const row: { state: unknown } | undefined = await tableQuery(runner)
    .select('s.state', 'state')
    .from('steam_state', 's')
    .getRawOne();
  if (row) {
    const { values, matches, dropped } = convertSteam(row.state);
    if (dropped.length) warnDropped('steam_state', '1', dropped);
    await tableQuery(runner).update('steam_state').set(values).where('id = 1').execute();

    const rows = Object.entries(matches).map(([code, match]) => {
      const converted = convertMatch(code, match);
      if (converted.dropped.length) warnDropped('valve_matches', code, converted.dropped);
      return converted.values;
    });
    // The columns are named for the same reason as in upCoach.
    for (let i = 0; i < rows.length; i += 500) {
      await tableQuery(runner)
        .insert()
        .into('valve_matches', Object.keys(rows[0]))
        .values(rows.slice(i, i + 500))
        .execute();
    }
  }

  await runner.dropCheckConstraint('steam_state', 'steam_state_no_plaintext');
  await runner.dropColumn('steam_state', 'state');
}

async function downSteam(runner: QueryRunner): Promise<void> {
  await runner.dropTable('valve_matches');
  for (const column of STEAM_COLUMNS) await runner.dropColumn('steam_state', column.name);
}

// ---- step 3: coach. A frozen copy of checkCoachState and encodeBlock in coach/coach-store.ts. ----

const COACH_ROLE = ['user', 'assistant'];
const COACH_TURN_KIND = ['report', 'chat'];
const COACH_BLOCK_TYPE = ['text', 'thinking', 'redacted_thinking', 'other'];

/** Checks one stored `state`. `dropped` lists the keys that have no column. */
function checkState(id: string, v: unknown): { state: any; dropped: string[] } {
  const check = (ok: boolean, field: string) => {
    if (!ok) throw shapeError('coach_states', id, field);
  };
  check(isObject(v), 'state');
  const state = v as Record<string, any>;
  check(typeof state.steamId === 'string', 'steamId');
  check(typeof state.report === 'string', 'report');
  check(Array.isArray(state.reportContent), 'reportContent');
  state.reportContent.forEach((b: unknown, i: number) => {
    check(isObject(b), `reportContent.${i}`);
    check(typeof (b as any).type === 'string', `reportContent.${i}.type`);
  });
  check(Array.isArray(state.chat), 'chat');
  const known = ['steamId', 'report', 'reportContent', 'chat'];
  const dropped = Object.keys(state).filter((k) => !known.includes(k));
  state.chat.forEach((t: any, i: number) => {
    check(isObject(t), `chat.${i}`);
    check(COACH_ROLE.includes(t.role), `chat.${i}.role`);
    for (const k of Object.keys(t)) {
      if (k !== 'role' && k !== 'content') dropped.push(`chat.${i}.${k}`);
    }
    if (typeof t.content === 'string') return;
    check(Array.isArray(t.content), `chat.${i}.content`);
    t.content.forEach((b: unknown, j: number) => check(isObject(b), `chat.${i}.content.${j}`));
  });
  return { state, dropped };
}

/** One content block as column values. Every block has the same keys, as the bulk insert needs. */
function blockColumns(b: Record<string, any>) {
  const none = {
    text: null,
    citations_null: null,
    thinking: null,
    signature: null,
    data: null,
    raw: null,
  };
  const exactly = (o: Record<string, any>, keys: string[]) =>
    Object.keys(o).length === keys.length && keys.every((k) => typeof o[k] === 'string');
  if (b.type === 'text') {
    if (exactly(b, ['type', 'text'])) {
      return { ...none, type: 'text', text: b.text, citations_null: false };
    }
    const { citations, ...rest } = b;
    if (citations === null && exactly(rest, ['type', 'text'])) {
      return { ...none, type: 'text', text: b.text, citations_null: true };
    }
  }
  if (b.type === 'thinking' && exactly(b, ['type', 'thinking', 'signature'])) {
    return { ...none, type: 'thinking', thinking: b.thinking, signature: b.signature };
  }
  if (b.type === 'redacted_thinking' && exactly(b, ['type', 'data'])) {
    return { ...none, type: 'redacted_thinking', data: b.data };
  }
  return { ...none, type: 'other', raw: b };
}

const demoForeignKey = (table: string) =>
  new TableForeignKey({
    columnNames: ['demo_id'],
    referencedTableName: table,
    referencedColumnNames: [table === 'demos' ? 'id' : 'demo_id'],
    onDelete: 'CASCADE',
  });

async function createCoachTables(runner: QueryRunner): Promise<void> {
  await runner.createTable(
    new Table({
      name: 'coach_reviews',
      columns: [
        { name: 'demo_id', type: 'text', isPrimary: true },
        { name: 'steam_id', type: 'text' },
        { name: 'report', type: 'text' },
        { name: 'updated_at', type: 'timestamptz', default: 'now()' },
      ],
    }),
  );
  await runner.createForeignKey('coach_reviews', demoForeignKey('demos'));

  await runner.createTable(
    new Table({
      name: 'coach_turns',
      columns: [
        { name: 'demo_id', type: 'text', isPrimary: true },
        { name: 'ordinal', type: 'integer', isPrimary: true },
        { name: 'kind', type: 'enum', enum: COACH_TURN_KIND, enumName: 'coach_turn_kind' },
        { name: 'role', type: 'enum', enum: COACH_ROLE, enumName: 'coach_role' },
        { name: 'content_text', type: 'text', isNullable: true },
        { name: 'created_at', type: 'timestamptz', default: 'now()' },
      ],
    }),
  );
  await runner.createForeignKey('coach_turns', demoForeignKey('coach_reviews'));

  await runner.createTable(
    new Table({
      name: 'coach_content_blocks',
      columns: [
        { name: 'demo_id', type: 'text', isPrimary: true },
        { name: 'turn_ordinal', type: 'integer', isPrimary: true },
        { name: 'ordinal', type: 'integer', isPrimary: true },
        { name: 'type', type: 'enum', enum: COACH_BLOCK_TYPE, enumName: 'coach_block_type' },
        { name: 'text', type: 'text', isNullable: true },
        { name: 'citations_null', type: 'boolean', isNullable: true },
        { name: 'thinking', type: 'text', isNullable: true },
        { name: 'signature', type: 'text', isNullable: true },
        { name: 'data', type: 'text', isNullable: true },
        { name: 'raw', type: 'jsonb', isNullable: true },
      ],
    }),
  );
  await runner.createForeignKey(
    'coach_content_blocks',
    new TableForeignKey({
      columnNames: ['demo_id', 'turn_ordinal'],
      referencedTableName: 'coach_turns',
      referencedColumnNames: ['demo_id', 'ordinal'],
      onDelete: 'CASCADE',
    }),
  );
}

async function upCoach(runner: QueryRunner): Promise<void> {
  await createCoachTables(runner);
  // The columns must be named: without an entity, TypeORM leaves them out of a multi-row insert, and
  // the values would then go in by the position of the table's columns.
  const insert = (table: string, ...values: object[]) =>
    tableQuery(runner).insert().into(table, Object.keys(values[0])).values(values).execute();

  const rows: Array<{ id: string; state: unknown; updated_at: Date }> = await tableQuery(runner)
    .select(['c.demo_id AS id', 'c.state AS state', 'c.updated_at AS updated_at'])
    .from('coach_states', 'c')
    .getRawMany();
  for (const row of rows) {
    const { state, dropped } = checkState(row.id, row.state);
    if (dropped.length) warnDropped('coach_states', row.id, dropped);
    await insert('coach_reviews', {
      demo_id: row.id,
      steam_id: state.steamId,
      report: state.report,
      updated_at: row.updated_at,
    });
    const turns = [{ role: 'assistant', content: state.reportContent }, ...state.chat];
    for (const [ordinal, turn] of turns.entries()) {
      const isText = typeof turn.content === 'string';
      await insert('coach_turns', {
        demo_id: row.id,
        ordinal,
        kind: ordinal === 0 ? 'report' : 'chat',
        role: turn.role,
        content_text: isText ? turn.content : null,
      });
      if (isText || turn.content.length === 0) continue;
      await insert(
        'coach_content_blocks',
        ...turn.content.map((b: Record<string, any>, i: number) => ({
          demo_id: row.id,
          turn_ordinal: ordinal,
          ordinal: i,
          ...blockColumns(b),
        })),
      );
    }
  }
  await runner.dropTable('coach_states');
}

async function downCoach(runner: QueryRunner): Promise<void> {
  for (const table of ['coach_content_blocks', 'coach_turns', 'coach_reviews']) {
    await runner.dropTable(table);
  }
}

// ---- step 4: json_import. The keys of `counts` become columns. ----

const IMPORT_COUNTS = ['demos', 'parsed', 'reviews', 'steam', 'settings', 'skipped'];

async function upJsonImport(runner: QueryRunner): Promise<void> {
  for (const name of IMPORT_COUNTS) {
    await runner.addColumn('json_import', new TableColumn({ name, type: 'integer', default: 0 }));
  }

  const row: { counts: unknown } | undefined = await tableQuery(runner)
    .select('j.counts', 'counts')
    .from('json_import', 'j')
    .getRawOne();
  if (row) {
    const counts = row.counts;
    if (!isObject(counts)) throw shapeError('json_import', '1', 'counts');
    const values: Record<string, number> = {};
    for (const name of IMPORT_COUNTS) {
      const value = counts[name];
      if (!isInteger(value) || value < 0) throw shapeError('json_import', '1', name);
      values[name] = value;
    }
    const dropped = Object.keys(counts).filter((k) => !IMPORT_COUNTS.includes(k));
    if (dropped.length) warnDropped('json_import', '1', dropped);
    await tableQuery(runner).update('json_import').set(values).where('id = 1').execute();
  }

  await runner.dropColumn('json_import', 'counts');
}

async function downJsonImport(runner: QueryRunner): Promise<void> {
  for (const name of IMPORT_COUNTS) await runner.dropColumn('json_import', name);
}

export class RelationalPhase11766600000000 implements MigrationInterface {
  name = 'RelationalPhase11766600000000';

  async up(runner: QueryRunner): Promise<void> {
    await upDemos(runner);
    await upSteam(runner);
    await upCoach(runner);
    await upJsonImport(runner);
  }

  async down(runner: QueryRunner): Promise<void> {
    await downJsonImport(runner);
    await downCoach(runner);
    await downSteam(runner);
    await downDemos(runner);
  }
}
