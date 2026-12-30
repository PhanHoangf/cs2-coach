import {
  MigrationInterface,
  QueryRunner,
  Table,
  TableColumnOptions,
  TableForeignKey,
} from 'typeorm';

const int = (name: string): TableColumnOptions => ({ name, type: 'integer' });
const text = (name: string): TableColumnOptions => ({ name, type: 'text' });

/** Where the players were. It starts empty, and the next start parses every demo again. */
export class Positions1766900000000 implements MigrationInterface {
  name = 'Positions1766900000000';

  async up(runner: QueryRunner): Promise<void> {
    await runner.createTable(
      new Table({
        name: 'positions',
        columns: [
          { ...text('demo_id'), isPrimary: true },
          { ...int('ordinal'), isPrimary: true },
          int('round'),
          text('player'),
          int('x'),
          int('y'),
          int('z'),
        ],
      }),
    );
    await runner.createForeignKey(
      'positions',
      new TableForeignKey({
        columnNames: ['demo_id'],
        referencedTableName: 'parsed_matches',
        referencedColumnNames: ['demo_id'],
        onDelete: 'CASCADE',
      }),
    );
  }

  async down(runner: QueryRunner): Promise<void> {
    await runner.dropTable('positions');
  }
}
