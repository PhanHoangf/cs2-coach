import {
  MigrationInterface,
  QueryRunner,
  Table,
  TableColumnOptions,
  TableForeignKey,
} from 'typeorm';

// Frozen copies of the enum values. `side`, `team` are shared by several columns.
const SIDE = ['T', 'CT'];
const TEAM = ['A', 'B'];
const HIT_GROUP = [
  'head',
  'neck',
  'chest',
  'stomach',
  'left_arm',
  'right_arm',
  'left_leg',
  'right_leg',
  'generic',
];
const UTILITY_TYPE = ['smoke', 'flash', 'he', 'molotov', 'decoy'];

const column = (name: string, type: string): TableColumnOptions => ({ name, type });
const text = (name: string) => column(name, 'text');
const int = (name: string) => column(name, 'integer');
const double = (name: string) => column(name, 'double precision');
const bool = (name: string) => column(name, 'boolean');
const enumOf = (name: string, values: string[], enumName: string): TableColumnOptions => ({
  name,
  type: 'enum',
  enum: values,
  enumName,
});
const side = (name: string) => enumOf(name, SIDE, 'side');
const team = (name: string) => enumOf(name, TEAM, 'team');
const nullable = (c: TableColumnOptions): TableColumnOptions => ({ ...c, isNullable: true });
const key = (c: TableColumnOptions): TableColumnOptions => ({ ...c, isPrimary: true });

const cascade = (
  columnNames: string[],
  referencedTableName: string,
  referencedColumnNames: string[],
) =>
  new TableForeignKey({
    columnNames,
    referencedTableName,
    referencedColumnNames,
    onDelete: 'CASCADE',
  });

interface Child {
  name: string;
  /** The parent table and the column that holds the parent's ordinal. */
  parent?: [table: string, column: string];
  columns: TableColumnOptions[];
  unique?: string[];
}

/** Parents first. */
const CHILDREN: Child[] = [
  {
    name: 'match_players',
    columns: [text('steam_id'), text('name'), team('team')],
    unique: ['demo_id', 'steam_id'],
  },
  {
    name: 'rounds',
    columns: [
      int('number'),
      int('start_tick'),
      int('end_tick'),
      nullable(side('winner_side')),
      nullable(team('winner_team')),
      text('reason'),
      nullable(int('bomb_plant_tick')),
      nullable(text('bomb_site')),
      int('score_a'),
      int('score_b'),
    ],
  },
  {
    name: 'round_players',
    parent: ['rounds', 'round_ordinal'],
    columns: [text('steam_id'), side('side'), int('equip_value'), int('balance')],
  },
  {
    name: 'kills',
    columns: [
      int('tick'),
      int('round'),
      nullable(text('attacker')),
      text('victim'),
      nullable(text('assister')),
      text('weapon'),
      bool('headshot'),
      bool('wallbang'),
      bool('through_smoke'),
      bool('attacker_blind'),
      bool('noscope'),
      int('distance'),
      side('victim_side'),
      nullable(side('attacker_side')),
      text('victim_place'),
      int('victim_speed'),
      double('victim_flash_duration'),
      int('victim_equip_value'),
      { ...text('victim_grenades'), isArray: true },
      nullable(int('attacker_speed')),
      nullable(int('attacker_equip_value')),
      nullable(int('attacker_health')),
    ],
  },
  {
    name: 'kill_snapshots',
    parent: ['kills', 'kill_ordinal'],
    columns: [
      text('steam_id'),
      text('name'),
      side('side'),
      bool('alive'),
      int('health'),
      int('x'),
      int('y'),
      int('z'),
      int('yaw'),
      text('place'),
      text('weapon'),
    ],
  },
  {
    name: 'hurts',
    columns: [
      int('tick'),
      int('round'),
      nullable(text('attacker')),
      text('victim'),
      int('damage'),
      text('weapon'),
      enumOf('hitgroup', HIT_GROUP, 'hit_group'),
    ],
  },
  {
    name: 'blinds',
    columns: [
      int('tick'),
      int('round'),
      nullable(text('attacker')),
      text('victim'),
      double('duration'),
    ],
  },
  {
    name: 'utility_events',
    columns: [
      int('tick'),
      int('round'),
      text('thrower'),
      enumOf('type', UTILITY_TYPE, 'utility_type'),
      int('x'),
      int('y'),
    ],
  },
  {
    name: 'sightings',
    columns: [
      int('round'),
      text('player'),
      text('enemy'),
      int('start_tick'),
      int('end_tick'),
      double('pitch'),
      double('yaw'),
      text('weapon'),
    ],
  },
  {
    name: 'shots',
    columns: [
      int('tick'),
      int('round'),
      text('shooter'),
      text('weapon'),
      int('speed'),
      double('pitch'),
      double('yaw'),
      bool('ducked'),
    ],
  },
];

/**
 * Phase 2: a parsed match is rows instead of one jsonb document. The old rows are dropped, and the
 * next start parses those demos again.
 */
export class RelationalPhase21766700000000 implements MigrationInterface {
  name = 'RelationalPhase21766700000000';

  async up(runner: QueryRunner): Promise<void> {
    await runner.dropTable('parsed_matches', true, true);

    await runner.createTable(
      new Table({
        name: 'parsed_matches',
        columns: [
          key(text('demo_id')),
          int('version'),
          text('map'),
          nullable(int('rank_type')),
          int('tick_rate'),
          nullable(text('geometry_id')),
          int('bounds_min_x'),
          int('bounds_max_x'),
          int('bounds_min_y'),
          int('bounds_max_y'),
          { ...int('walkable'), isArray: true },
          { ...column('saved_at', 'timestamptz'), default: 'now()' },
        ],
      }),
    );
    await runner.createForeignKey('parsed_matches', cascade(['demo_id'], 'demos', ['id']));

    for (const { name, parent, columns, unique } of CHILDREN) {
      const keys = ['demo_id', ...(parent ? [parent[1]] : [])];
      await runner.createTable(
        new Table({
          name,
          columns: [
            key(text('demo_id')),
            ...(parent ? [key(int(parent[1]))] : []),
            key(int('ordinal')),
            ...columns,
          ],
          uniques: unique ? [{ columnNames: unique }] : [],
        }),
      );
      await runner.createForeignKey(name, cascade(['demo_id'], 'parsed_matches', ['demo_id']));
      if (parent) {
        await runner.createForeignKey(name, cascade(keys, parent[0], ['demo_id', 'ordinal']));
      }
    }
  }

  async down(runner: QueryRunner): Promise<void> {
    for (const { name } of [...CHILDREN].reverse()) await runner.dropTable(name);
    await runner.dropTable('parsed_matches');
  }
}
