import {
  MigrationInterface,
  QueryRunner,
  Table,
  TableColumnOptions,
  TableForeignKey,
} from 'typeorm';

/** Frozen copy. The enum type was created by phase 2. */
const UTILITY_TYPE = ['smoke', 'flash', 'he', 'molotov', 'decoy'];

const int = (name: string): TableColumnOptions => ({ name, type: 'integer' });
const text = (name: string): TableColumnOptions => ({ name, type: 'text' });

/** Where grenades went off. It starts empty, and the next start parses every demo again. */
export class Detonations1766800000000 implements MigrationInterface {
  name = 'Detonations1766800000000';

  async up(runner: QueryRunner): Promise<void> {
    await runner.createTable(
      new Table({
        name: 'detonations',
        columns: [
          { ...text('demo_id'), isPrimary: true },
          { ...int('ordinal'), isPrimary: true },
          int('tick'),
          int('round'),
          text('thrower'),
          { name: 'type', type: 'enum', enum: UTILITY_TYPE, enumName: 'utility_type' },
          int('x'),
          int('y'),
          int('z'),
        ],
      }),
    );
    await runner.createForeignKey(
      'detonations',
      new TableForeignKey({
        columnNames: ['demo_id'],
        referencedTableName: 'parsed_matches',
        referencedColumnNames: ['demo_id'],
        onDelete: 'CASCADE',
      }),
    );
  }

  async down(runner: QueryRunner): Promise<void> {
    await runner.dropTable('detonations');
  }
}
