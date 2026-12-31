// Maps a MatchData to and from the rows of the parsed-match tables
// (docs/relational-data-model/schema.md, section 4), and writes and reads those rows. The mapping
// (`matchToRows`, `rowsToMatch`) is pure.
import type { EntityManager, EntityTarget, ObjectLiteral } from 'typeorm';
import {
  BlindRow,
  DetonationRow,
  HurtRow,
  KillRow,
  KillSnapshotRow,
  MatchPlayerRow,
  ParsedMatchRow,
  RoundPlayerRow,
  RoundRow,
  ShotRow,
  SightingRow,
  TrackRow,
  UtilityEventRow,
} from './match-entities';
import type {
  Blind,
  Detonation,
  Hurt,
  Kill,
  MatchData,
  PlayerInfo,
  PlayerRoundState,
  PlayerSnapshot,
  Round,
  Shot,
  Sighting,
  Track,
  UtilityEvent,
} from '../types';

/** Key of a child row. `ordinal` is the index in the array the row comes from. */
interface ChildKey {
  demoId: string;
  ordinal: number;
}

export interface ParsedColumns {
  demoId: string;
  version: number;
  map: string;
  rankType: number | null;
  tickRate: number;
  geometryId: string | null;
  boundsMinX: number;
  boundsMaxX: number;
  boundsMinY: number;
  boundsMaxY: number;
  /** [x0, y0, x1, y1, ...] */
  walkable: number[];
}

export interface MatchPlayerColumns extends ChildKey, PlayerInfo {}
export interface RoundColumns extends ChildKey, Omit<Round, 'players'> {}
export interface RoundPlayerColumns extends ChildKey, PlayerRoundState {
  roundOrdinal: number;
}
export interface KillColumns extends ChildKey, Omit<Kill, 'snapshot'> {}
export interface KillSnapshotColumns extends ChildKey, PlayerSnapshot {
  killOrdinal: number;
}
export interface HurtColumns extends ChildKey, Hurt {}
export interface BlindColumns extends ChildKey, Blind {}
export interface UtilityColumns extends ChildKey, UtilityEvent {}
export interface DetonationColumns extends ChildKey, Detonation {}
export interface SightingColumns extends ChildKey, Omit<Sighting, 'start' | 'end'> {
  startTick: number;
  endTick: number;
}
export interface ShotColumns extends ChildKey, Shot {}
export interface TrackColumns extends ChildKey, Track {}

export interface MatchRows {
  parsed: ParsedColumns;
  players: MatchPlayerColumns[];
  rounds: RoundColumns[];
  roundPlayers: RoundPlayerColumns[];
  kills: KillColumns[];
  killSnapshots: KillSnapshotColumns[];
  hurts: HurtColumns[];
  blinds: BlindColumns[];
  utility: UtilityColumns[];
  detonations: DetonationColumns[];
  sightings: SightingColumns[];
  shots: ShotColumns[];
}

/** Rows per INSERT, so that a statement stays under PostgreSQL's limit of 65535 parameters. */
export function chunkSize(columns: number): number {
  return Math.min(1000, Math.floor(60000 / columns));
}

export function matchToRows(d: MatchData): MatchRows {
  const { demoId } = d;
  const keyed = <T extends object>(items: T[]) =>
    items.map((item, ordinal) => ({ demoId, ordinal, ...item }));
  return {
    parsed: {
      demoId,
      version: d.version,
      map: d.map,
      rankType: d.rankType,
      tickRate: d.tickRate,
      geometryId: d.geometryId,
      boundsMinX: d.bounds.minX,
      boundsMaxX: d.bounds.maxX,
      boundsMinY: d.bounds.minY,
      boundsMaxY: d.bounds.maxY,
      walkable: d.walkable.flat(),
    },
    players: keyed(d.players),
    rounds: keyed(d.rounds.map(({ players, ...round }) => round)),
    roundPlayers: d.rounds.flatMap((r, roundOrdinal) =>
      keyed(r.players).map((p) => ({ ...p, roundOrdinal })),
    ),
    kills: keyed(
      d.kills.map(({ snapshot, victimGrenades, ...kill }) => ({
        ...kill,
        victimGrenades: [...victimGrenades],
      })),
    ),
    killSnapshots: d.kills.flatMap((k, killOrdinal) =>
      keyed(k.snapshot).map((s) => ({ ...s, killOrdinal })),
    ),
    hurts: keyed(d.hurts),
    blinds: keyed(d.blinds),
    utility: keyed(d.utility),
    detonations: keyed(d.detonations),
    sightings: keyed(
      d.sightings.map(({ start, end, ...s }) => ({
        ...s,
        startTick: start,
        endTick: end,
      })),
    ),
    shots: keyed(d.shots),
  };
}

function groupBy<T, V>(rows: T[], key: (row: T) => number, map: (row: T) => V): Map<number, V[]> {
  const groups = new Map<number, V[]>();
  for (const row of rows) {
    const group = groups.get(key(row));
    if (group) group.push(map(row));
    else groups.set(key(row), [map(row)]);
  }
  return groups;
}

/**
 * The inverse of `matchToRows`. The rows of each list must be sorted by their key. Objects are built
 * property by property, so that the JSON output has the key order of the parser.
 */
export function rowsToMatch(r: MatchRows): MatchData {
  const p = r.parsed;
  const roundPlayers = groupBy(
    r.roundPlayers,
    (row) => row.roundOrdinal,
    (row): PlayerRoundState => ({
      steamId: row.steamId,
      side: row.side,
      equipValue: row.equipValue,
      balance: row.balance,
    }),
  );
  const snapshots = groupBy(
    r.killSnapshots,
    (row) => row.killOrdinal,
    (row): PlayerSnapshot => ({
      steamId: row.steamId,
      name: row.name,
      side: row.side,
      alive: row.alive,
      health: row.health,
      x: row.x,
      y: row.y,
      z: row.z,
      yaw: row.yaw,
      place: row.place,
      weapon: row.weapon,
    }),
  );
  const walkable: [number, number][] = [];
  for (let i = 0; i < p.walkable.length; i += 2) {
    walkable.push([p.walkable[i], p.walkable[i + 1]]);
  }
  return {
    version: p.version,
    demoId: p.demoId,
    map: p.map,
    rankType: p.rankType,
    tickRate: p.tickRate,
    geometryId: p.geometryId,
    players: r.players.map((row) => ({
      steamId: row.steamId,
      name: row.name,
      team: row.team,
    })),
    rounds: r.rounds.map((row) => ({
      number: row.number,
      startTick: row.startTick,
      endTick: row.endTick,
      winnerSide: row.winnerSide,
      winnerTeam: row.winnerTeam,
      reason: row.reason,
      bombPlantTick: row.bombPlantTick,
      bombSite: row.bombSite,
      players: roundPlayers.get(row.ordinal) ?? [],
      scoreA: row.scoreA,
      scoreB: row.scoreB,
    })),
    kills: r.kills.map((row) => ({
      tick: row.tick,
      round: row.round,
      attacker: row.attacker,
      victim: row.victim,
      assister: row.assister,
      weapon: row.weapon,
      headshot: row.headshot,
      wallbang: row.wallbang,
      throughSmoke: row.throughSmoke,
      attackerBlind: row.attackerBlind,
      noscope: row.noscope,
      distance: row.distance,
      victimSide: row.victimSide,
      attackerSide: row.attackerSide,
      victimPlace: row.victimPlace,
      victimSpeed: row.victimSpeed,
      victimFlashDuration: row.victimFlashDuration,
      victimEquipValue: row.victimEquipValue,
      victimGrenades: [...row.victimGrenades],
      attackerSpeed: row.attackerSpeed,
      attackerEquipValue: row.attackerEquipValue,
      attackerHealth: row.attackerHealth,
      snapshot: snapshots.get(row.ordinal) ?? [],
    })),
    hurts: r.hurts.map((row) => ({
      tick: row.tick,
      round: row.round,
      attacker: row.attacker,
      victim: row.victim,
      damage: row.damage,
      weapon: row.weapon,
      hitgroup: row.hitgroup,
    })),
    blinds: r.blinds.map((row) => ({
      tick: row.tick,
      round: row.round,
      attacker: row.attacker,
      victim: row.victim,
      duration: row.duration,
    })),
    sightings: r.sightings.map((row) => ({
      round: row.round,
      player: row.player,
      enemy: row.enemy,
      start: row.startTick,
      end: row.endTick,
      pitch: row.pitch,
      yaw: row.yaw,
      weapon: row.weapon,
    })),
    shots: r.shots.map((row) => ({
      tick: row.tick,
      round: row.round,
      shooter: row.shooter,
      weapon: row.weapon,
      speed: row.speed,
      pitch: row.pitch,
      yaw: row.yaw,
      ducked: row.ducked,
      aimOff: row.aimOff,
    })),
    utility: r.utility.map((row) => ({
      tick: row.tick,
      round: row.round,
      thrower: row.thrower,
      type: row.type,
      x: row.x,
      y: row.y,
    })),
    detonations: r.detonations.map((row) => ({
      tick: row.tick,
      round: row.round,
      thrower: row.thrower,
      type: row.type,
      x: row.x,
      y: row.y,
      z: row.z,
    })),
    walkable,
    bounds: {
      minX: p.boundsMinX,
      maxX: p.boundsMaxX,
      minY: p.boundsMinY,
      maxY: p.boundsMaxY,
    },
  };
}

async function insertRows(
  em: EntityManager,
  entity: EntityTarget<ObjectLiteral>,
  rows: object[],
): Promise<void> {
  const size = chunkSize(em.dataSource.getMetadata(entity).columns.length);
  for (let i = 0; i < rows.length; i += size) {
    await em
      .createQueryBuilder()
      .insert()
      .into(entity)
      .values(rows.slice(i, i + size))
      .updateEntity(false)
      .execute();
  }
}

/**
 * Replaces the stored match of `data.demoId` and how its players moved. Call it inside a
 * transaction.
 */
export async function saveMatch(
  em: EntityManager,
  data: MatchData,
  tracks: Track[] = [],
): Promise<void> {
  const rows = matchToRows(data);
  // The child rows go with the parent (cascade).
  await em.getRepository(ParsedMatchRow).delete({ demoId: data.demoId });
  await insertRows(em, ParsedMatchRow, [rows.parsed]);
  // Parents first.
  await insertRows(em, MatchPlayerRow, rows.players);
  await insertRows(em, RoundRow, rows.rounds);
  await insertRows(em, RoundPlayerRow, rows.roundPlayers);
  await insertRows(em, KillRow, rows.kills);
  await insertRows(em, KillSnapshotRow, rows.killSnapshots);
  await insertRows(em, HurtRow, rows.hurts);
  await insertRows(em, BlindRow, rows.blinds);
  await insertRows(em, UtilityEventRow, rows.utility);
  await insertRows(em, DetonationRow, rows.detonations);
  await insertRows(em, SightingRow, rows.sightings);
  await insertRows(em, ShotRow, rows.shots);
  await insertRows(
    em,
    TrackRow,
    tracks.map((t, ordinal) => ({ demoId: data.demoId, ordinal, ...t })),
  );
}

/** The rows of one demo as plain objects with the entity's property names, sorted by `order`. */
function readRows<T>(
  em: EntityManager,
  entity: EntityTarget<ObjectLiteral>,
  demoId: string,
  order: string[] = ['ordinal'],
): Promise<T[]> {
  const query = em.createQueryBuilder().from(entity, 'r').where('r.demoId = :demoId', { demoId });
  for (const { propertyName } of em.dataSource.getMetadata(entity).columns) {
    if (propertyName !== 'savedAt') query.addSelect(`r.${propertyName}`, propertyName);
  }
  for (const property of order) query.addOrderBy(`r.${property}`);
  return query.getRawMany<T>();
}

/** The stored match, or null. All tables are read from one snapshot. */
export function loadMatch(manager: EntityManager, id: string): Promise<MatchData | null> {
  return manager.transaction('REPEATABLE READ', async (em) => {
    const [parsed] = await readRows<ParsedColumns>(em, ParsedMatchRow, id, []);
    if (!parsed) return null;
    return rowsToMatch({
      parsed,
      players: await readRows(em, MatchPlayerRow, id),
      rounds: await readRows(em, RoundRow, id),
      roundPlayers: await readRows(em, RoundPlayerRow, id, ['roundOrdinal', 'ordinal']),
      kills: await readRows(em, KillRow, id),
      killSnapshots: await readRows(em, KillSnapshotRow, id, ['killOrdinal', 'ordinal']),
      hurts: await readRows(em, HurtRow, id),
      blinds: await readRows(em, BlindRow, id),
      utility: await readRows(em, UtilityEventRow, id),
      detonations: await readRows(em, DetonationRow, id),
      sightings: await readRows(em, SightingRow, id),
      shots: await readRows(em, ShotRow, id),
    });
  });
}

/** How one player moved in a stored match, or everyone in one of its rounds, in time order. */
export function loadTracks(
  manager: EntityManager,
  demoId: string,
  of: { player: string } | { round: number },
): Promise<Track[]> {
  return manager.getRepository(TrackRow).find({
    select: { round: true, player: true, start: true, x: true, y: true, z: true, yaw: true },
    where: { demoId, ...of },
    order: { ordinal: 'ASC' },
  });
}

/** What the start needs to know about every stored match, without its rows. */
export function readParsedIndex(manager: EntityManager) {
  return manager
    .getRepository(ParsedMatchRow)
    .find({ select: { demoId: true, version: true, rankType: true, geometryId: true } });
}
