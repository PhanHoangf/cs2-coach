import {
  MigrationInterface,
  QueryRunner,
  Table,
  TableColumnOptions,
  TableForeignKey,
} from 'typeorm';

const int = (name: string): TableColumnOptions => ({ name, type: 'integer' });
const ints = (name: string): TableColumnOptions => ({ name, type: 'integer', isArray: true });
const text = (name: string): TableColumnOptions => ({ name, type: 'text' });

/** A child table of `parsed_matches`, with one row per array element. */
async function createChild(runner: QueryRunner, name: string, columns: TableColumnOptions[]) {
  await runner.createTable(
    new Table({
      name,
      columns: [
        { ...text('demo_id'), isPrimary: true },
        { ...int('ordinal'), isPrimary: true },
        ...columns,
      ],
    }),
  );
  await runner.createForeignKey(
    name,
    new TableForeignKey({
      columnNames: ['demo_id'],
      referencedTableName: 'parsed_matches',
      referencedColumnNames: ['demo_id'],
      onDelete: 'CASCADE',
    }),
  );
}

/**
 * How the players moved, as one row per player and round instead of one per sample. It starts empty,
 * and the next start parses every demo again.
 */
export class Tracks1767000000000 implements MigrationInterface {
  name = 'Tracks1767000000000';

  async up(runner: QueryRunner): Promise<void> {
    await runner.dropTable('positions');
    await createChild(runner, 'tracks', [
      int('round'),
      text('player'),
      int('start'),
      ints('x'),
      ints('y'),
      ints('z'),
      ints('yaw'),
    ]);
  }

  async down(runner: QueryRunner): Promise<void> {
    await runner.dropTable('tracks');
    await createChild(runner, 'positions', [
      int('round'),
      text('player'),
      int('x'),
      int('y'),
      int('z'),
    ]);
  }
}
