// Run by database.test.ts (TS-13) in its own process. Not part of the test/*.test.ts glob.
import '../helpers/temp-data-dir';
import '../helpers/temp-database';
import { test } from 'node:test';
import * as fs from 'fs';
import { testDb } from '../helpers/temp-database';

test('testdb child opens its schema', async () => {
  await testDb();
  fs.writeFileSync(process.env.TESTDB_SCHEMA_FILE!, process.env.DATABASE_SCHEMA!);
});
