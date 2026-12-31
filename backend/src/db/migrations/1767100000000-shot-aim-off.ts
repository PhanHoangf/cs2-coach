import { MigrationInterface, QueryRunner, TableColumn } from 'typeorm';

/** How far off a visible enemy each shot was aimed. Old rows are replaced when the demo is parsed again. */
export class ShotAimOff1767100000000 implements MigrationInterface {
  name = 'ShotAimOff1767100000000';

  async up(runner: QueryRunner): Promise<void> {
    await runner.addColumn(
      'shots',
      new TableColumn({ name: 'aim_off', type: 'double precision', isNullable: true }),
    );
  }

  async down(runner: QueryRunner): Promise<void> {
    await runner.dropColumn('shots', 'aim_off');
  }
}
