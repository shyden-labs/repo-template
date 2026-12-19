/**
 * Checks that each self-test case that must fail did so at the step it is about, and that nothing else failed
 * (shyden-labs/repo-template#428). In run 50437351857 a case failed before its first step, on a missing lockfile pin,
 * and its assert, which read only "failure", went green.
 *
 *   node scripts/self-test-failures.ts <owner/repo> <run id> <attempt>
 *
 * The cases and their steps are in tests/fixtures/ci/expected-failures.json, each named as GitHub lists it after
 * `self-test / `. It exits 1, with one annotation for each job that is wrong.
 */
import { readFileSync } from 'node:fs';
import { runIfEntry } from './cli.ts';
import { main as printJobs } from './run-jobs.ts';

const PREFIX = 'self-test / ';
const EXPECTED_FILE = 'tests/fixtures/ci/expected-failures.json';

interface FinishedJob {
  name: string;
  conclusion: string | null;
  steps: { name: string; conclusion: string | null }[];
}

const quoted = (steps: readonly string[]): string => steps.map((step) => `'${step}'`).join(', ') || 'no step';

/** One line for each self-test job that failed at the wrong step, did not fail though it should, or should not have. */
export function wrongFailures(jobs: readonly FinishedJob[], expected: Readonly<Record<string, readonly string[]>>): string[] {
  const cases = new Map(jobs.filter(({ name }) => name.startsWith(PREFIX)).map((job) => [job.name.slice(PREFIX.length), job]));
  const failedSteps = (job: FinishedJob): string =>
    quoted(job.steps.filter((step) => step.conclusion === 'failure').map((step) => step.name));
  const wrong: string[] = [];
  for (const [name, steps] of Object.entries(expected)) {
    const job = cases.get(name);
    if (job === undefined) wrong.push(`${name} is not in the run`);
    else if (job.conclusion !== 'failure')
      wrong.push(`${name} ended ${job.conclusion ?? 'nothing'}, expected a failure at ${quoted(steps)}`);
    else if (failedSteps(job) !== quoted(steps)) wrong.push(`${name} failed at ${failedSteps(job)}, expected ${quoted(steps)}`);
  }
  for (const [name, job] of cases) {
    if (job.conclusion === 'failure' && !(name in expected)) {
      wrong.push(`${name} failed at ${failedSteps(job)}, and is not listed as a case that fails`);
    }
  }
  return wrong;
}

export async function main(args: string[]): Promise<number> {
  const expected = JSON.parse(readFileSync(EXPECTED_FILE, 'utf8')) as Record<string, string[]>;
  let printed = '';
  await printJobs([...args, ...Object.keys(expected).map((name) => PREFIX + name)], (text) => {
    printed += text;
  });
  const jobs = printed
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => JSON.parse(line) as FinishedJob);
  const wrong = wrongFailures(jobs, expected);
  for (const line of wrong) console.log(`::error title=self-test assert-all::${line}`);
  if (wrong.length === 0)
    console.log(`All ${Object.keys(expected).length} cases that must fail did so at their own step, and nothing else failed.`);
  return wrong.length === 0 ? 0 : 1;
}

await runIfEntry(import.meta.url, main);
