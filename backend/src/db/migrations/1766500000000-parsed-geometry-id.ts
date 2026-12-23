import { MigrationInterface, QueryRunner, TableColumn } from 'typeorm';

export class ParsedGeometryId1766500000000 implements MigrationInterface {
  name = 'ParsedGeometryId1766500000000';

  async up(runner: QueryRunner): Promise<void> {
    await runner.addColumn(
      'parsed_matches',
      new TableColumn({ name: 'geometry_id', type: 'text', isNullable: true }),
    );
  }

  async down(runner: QueryRunner): Promise<void> {
    await runner.dropColumn('parsed_matches', 'geometry_id');
  }
}
