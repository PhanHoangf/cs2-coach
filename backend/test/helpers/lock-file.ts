import type { TestContext } from 'node:test';
import * as fs from 'fs';
import * as path from 'path';

/** Makes the next `times` saves of a data file fail, as Windows does while another program has it open. */
export function lockFile(t: TestContext, name: string, times = Infinity) {
  const rename = fs.renameSync;
  const mock = t.mock.method(require('fs'), 'renameSync', (from: string, to: string) => {
    if (path.basename(to) === name && times-- > 0) throw Object.assign(new Error(`EPERM: ${name} is locked`), { code: 'EPERM' });
    rename(from, to);
  });
  return { release: () => mock.mock.restore() };
}

/** Makes the next `times` reads of a data file fail, as Windows does while another program has it open exclusively. */
export function lockReads(t: TestContext, name: string, times = Infinity) {
  t.mock.method(Atomics, 'wait', () => 'timed-out'); // the pauses between tries would only slow the test down
  const read = fs.readFileSync;
  const mock = t.mock.method(require('fs'), 'readFileSync', (file: any, ...rest: any[]) => {
    if (path.basename(String(file)) === name && times-- > 0) throw Object.assign(new Error(`EBUSY: ${name} is locked`), { code: 'EBUSY' });
    return (read as any)(file, ...rest);
  });
  return { release: () => mock.mock.restore() };
}
