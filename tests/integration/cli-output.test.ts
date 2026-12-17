import { describe, it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import { BYTES } from '../fixtures/cli/large-output.ts';

/**
 * Node writes to a pipe asynchronously, so a script that ends with `process.exit` loses whatever is past the
 * pipe's 64 KB buffer (run 50102357984 lost `run-jobs.ts`'s job list; shyden-labs/repo-template#371). Only a real
 * process reading through a real pipe shows it, so this is an integration test (shyden-labs/repo-template#327).
 */
describe('a script started through runIfEntry', () => {
  it('delivers every byte of a write larger than the pipe buffer, then exits with the code main returned', () => {
    const result = spawnSync(process.execPath, ['tests/fixtures/cli/large-output.ts'], {
      encoding: 'utf8',
      maxBuffer: BYTES * 2,
    });
    expect(result.stderr).toBe('');
    expect(result.stdout.length).toBe(BYTES);
    expect(result.status).toBe(3);
  });
});
