/**
 * Checks that every self-test case that must fail failed at the step it is about, and that no other self-test job
 * failed (shyden-labs/repo-template#428). In run 50437351857 a case failed while its job was being set up, and its
 * assert, which read only "failure", went green.
 *
 *   node scripts/self-test-failures.ts <owner/repo> <run id> <attempt>
 *
 * EXPECTED_FILE lists each case, named as GitHub lists its job after `self-test / `, with the steps that must fail.
 * Exits 1 with an annotation for each job that is wrong; a listed case missing from the run fails in run-jobs.ts,
 * which waits for it and then names it.
 */
import { readFileSync } from 'node:fs';
import { runIfEntry } from './cli.ts';
import { main as printJobs } from './run-jobs.ts';

export const EXPECTED_FILE = 'tests/fixtures/ci/expected-failures.json';
const PREFIX = 'self-test / ';

interface RunJob {
  name: string;
  conclusion: string;
  steps: { name: string; conclusion: string | null }[];
}

/** What is wrong with how a job ended, or nothing. `expected` is undefined for a job that is not on the list. */
function problem({ conclusion, steps }: RunJob, expected: string[] | undefined): string | undefined {
  const quote = (names: string[]): string => names.map((name) => `'${name}'`).join(', ') || 'no step';
  const failed = quote(steps.filter((step) => step.conclusion === 'failure').map((step) => step.name));
  if (expected === undefined) {
    return conclusion === 'failure' ? `failed at ${failed}, and is not listed as a case that fails` : undefined;
  }
  if (conclusion !== 'failure') return `ended ${conclusion}, expected a failure at ${quote(expected)}`;
  return failed === quote(expected) ? undefined : `failed at ${failed}, expected ${quote(expected)}`;
}

export async function main(args: string[]): Promise<number> {
  const expected = JSON.parse(readFileSync(EXPECTED_FILE, 'utf8')) as Partial<Record<string, string[]>>;
  const cases = Object.keys(expected);
  const lines: string[] = [];
  await printJobs([...args, ...cases.map((name) => PREFIX + name)], (text) => void lines.push(...text.trim().split('\n')));
  let wrong = 0;
  for (const job of lines.map((line) => JSON.parse(line) as RunJob).filter(({ name }) => name.startsWith(PREFIX))) {
    const name = job.name.slice(PREFIX.length);
    const found = problem(job, expected[name]);
    if (found === undefined) continue;
    wrong += 1;
    console.log(`::error title=self-test assert-all::${name} ${found}`);
  }
  if (wrong > 0) return 1;
  console.log(`All ${cases.length} cases that must fail did so at their own step, and nothing else failed.`);
  return 0;
}

await runIfEntry(import.meta.url, main);
