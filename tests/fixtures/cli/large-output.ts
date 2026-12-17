/**
 * A script that writes more than a pipe's 64 KB buffer through `runIfEntry` and returns 3. The integration test
 * `tests/integration/cli-output.test.ts` reads it through a pipe (shyden-labs/repo-template#371).
 */
import { runIfEntry } from '../../../scripts/cli.ts';

export const BYTES = 1_000_000;

export function main(): number {
  process.stdout.write('x'.repeat(BYTES));
  return 3;
}

await runIfEntry(import.meta.url, main);
