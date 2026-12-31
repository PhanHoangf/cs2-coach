import { MigrationInterface, QueryRunner, Table } from 'typeorm';

/** One practice goal per Steam account. */
export class PracticeGoals1767200000000 implements MigrationInterface {
  name = 'PracticeGoals1767200000000';

  async up(runner: QueryRunner): Promise<void> {
    await runner.createTable(
      new Table({
        name: 'practice_goals',
        columns: [
          { name: 'steam_id', type: 'text', isPrimary: true },
          { name: 'tag', type: 'text' },
          { name: 'target_pct', type: 'smallint' },
          { name: 'started_at', type: 'timestamptz' },
        ],
      }),
    );
  }

  async down(runner: QueryRunner): Promise<void> {
    await runner.dropTable('practice_goals');
  }
}
