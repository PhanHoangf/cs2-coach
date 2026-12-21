// Must be the first import of a test file: storage.ts resolves DATA_DIR when it is loaded.
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cs2coach-test-'));
process.env.DATA_DIR = dir;
process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));
