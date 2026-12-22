import { MigrationInterface, QueryRunner, Table, TableCheck, TableForeignKey } from 'typeorm';

const updatedAt = (name: string) => ({
  name,
  type: 'timestamptz',
  isNullable: false,
  default: 'now()',
});

export class InitialSchema1766400000000 implements MigrationInterface {
  name = 'InitialSchema1766400000000';

  async up(runner: QueryRunner): Promise<void> {
    await runner.createTable(
      new Table({
        name: 'demos',
        columns: [
          { name: 'id', type: 'text', isPrimary: true },
          { name: 'meta', type: 'jsonb', isNullable: false },
          updatedAt('updated_at'),
        ],
      }),
      true,
    );

    await runner.createTable(
      new Table({
        name: 'parsed_matches',
        columns: [
          { name: 'demo_id', type: 'text', isPrimary: true },
          { name: 'version', type: 'integer', isNullable: false },
          { name: 'rank_type', type: 'integer', isNullable: true },
          { name: 'data', type: 'jsonb', isNullable: false },
          updatedAt('saved_at'),
        ],
      }),
      true,
    );
    await runner.createForeignKey(
      'parsed_matches',
      new TableForeignKey({
        columnNames: ['demo_id'],
        referencedTableName: 'demos',
        referencedColumnNames: ['id'],
        onDelete: 'CASCADE',
      }),
    );

    await runner.createTable(
      new Table({
        name: 'coach_states',
        columns: [
          { name: 'demo_id', type: 'text', isPrimary: true },
          { name: 'state', type: 'jsonb', isNullable: false },
          updatedAt('updated_at'),
        ],
      }),
      true,
    );
    await runner.createForeignKey(
      'coach_states',
      new TableForeignKey({
        columnNames: ['demo_id'],
        referencedTableName: 'demos',
        referencedColumnNames: ['id'],
        onDelete: 'CASCADE',
      }),
    );

    await runner.createTable(
      new Table({
        name: 'settings',
        columns: [
          { name: 'id', type: 'smallint', isPrimary: true },
          { name: 'steam_id', type: 'text', isNullable: true },
          { name: 'name', type: 'text', isNullable: true },
          updatedAt('updated_at'),
        ],
        checks: [new TableCheck({ name: 'settings_single_row', expression: 'id = 1' })],
      }),
      true,
    );

    await runner.createTable(
      new Table({
        name: 'steam_state',
        columns: [
          { name: 'id', type: 'smallint', isPrimary: true },
          { name: 'state', type: 'jsonb', isNullable: false },
          { name: 'refresh_token_enc', type: 'text', isNullable: true },
          { name: 'auth_code_enc', type: 'text', isNullable: true },
          updatedAt('updated_at'),
        ],
        checks: [
          new TableCheck({ name: 'steam_state_single_row', expression: 'id = 1' }),
          new TableCheck({
            name: 'steam_state_no_plaintext',
            expression:
              "state #>> '{gc,refreshToken}' IS NULL AND state #>> '{fetch,authCode}' IS NULL",
          }),
        ],
      }),
      true,
    );

    await runner.createTable(
      new Table({
        name: 'json_import',
        columns: [
          { name: 'id', type: 'smallint', isPrimary: true },
          { name: 'imported_at', type: 'timestamptz', isNullable: false, default: 'now()' },
          { name: 'counts', type: 'jsonb', isNullable: false },
          { name: 'files_moved_at', type: 'timestamptz', isNullable: true },
        ],
        checks: [new TableCheck({ name: 'json_import_single_row', expression: 'id = 1' })],
      }),
      true,
    );
  }

  async down(runner: QueryRunner): Promise<void> {
    for (const t of [
      'json_import',
      'steam_state',
      'settings',
      'coach_states',
      'parsed_matches',
      'demos',
    ]) {
      await runner.dropTable(t, true, true);
    }
  }
}
