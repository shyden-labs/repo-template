/**
 * Prints a workflow run attempt's jobs, one JSON object a line, once every job asked about has a conclusion
 * (shyden-labs/repo-template#367). The self-test's asserts read each job's conclusion from GitHub's jobs API, and
 * GitHub can list a job that has just ended without its conclusion: run 50094255391 read one as 'none' 12 s after
 * it finished. A busy resource is waited for, never retried, so this polls the same endpoint every 5 s and fails
 * at 60 s naming every job still without one.
 *
 *   node scripts/run-jobs.ts <owner/repo> <run id> <attempt> <job> [<job> ...]
 *
 * A job is matched as the asserts match it: by the end of its name, so `promote-pass / rollback` finds the job a
 * reusable-workflow call names `promote-pass / rollback`.
 */
import { execFileSync } from 'node:child_process';
import { runIfEntry } from './cli.ts';
import { toolPath } from './tools.ts';

export const USAGE = 'usage: node scripts/run-jobs.ts <owner/repo> <run id> <attempt> <job> [<job> ...]';
export const WAIT_CEILING_MS = 60_000;
export const POLL_MS = 5_000;
/** GitHub's default page size for listing a run's jobs. */
export const PAGE_SIZE = 30;

const REPO_PATTERN = /^[\w.-]+\/[\w.-]+$/;
const NUMBER_PATTERN = /^\d+$/;

export interface Job {
  name: string;
  status: string;
  conclusion: string | null;
}

/** The names among `names` that no listed job ending in that name has concluded yet. */
function unconcluded(jobs: readonly Job[], names: readonly string[]): string[] {
  return names.filter((name) => {
    const matching = jobs.filter((job) => job.name.endsWith(name));
    return matching.length === 0 || matching.some((job) => job.conclusion === null);
  });
}

/**
 * Reads the jobs until every name has a conclusion, `POLL_MS` apart, and returns that last read. After
 * `WAIT_CEILING_MS` of waiting it throws, naming the jobs still without one.
 */
export async function waitForJobs(read: () => Job[], names: readonly string[], sleep: (ms: number) => Promise<void>): Promise<Job[]> {
  for (let waited = 0; ; waited += POLL_MS) {
    const jobs = read();
    const waiting = unconcluded(jobs, names);
    if (waiting.length === 0) return jobs;
    if (waited >= WAIT_CEILING_MS) {
      const list = waiting.map((name) => `'${name}'`).join(', ');
      throw new Error(`after ${WAIT_CEILING_MS / 1000} s, GitHub still reports no conclusion for: ${list}`);
    }
    await sleep(POLL_MS);
  }
}

export async function main(
  args: string[],
  write: (text: string) => void = (text) => void process.stdout.write(text),
  sleep: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
): Promise<number> {
  const [repo, runId, attempt, ...names] = args;
  if (
    repo === undefined ||
    !REPO_PATTERN.test(repo) ||
    runId === undefined ||
    !NUMBER_PATTERN.test(runId) ||
    attempt === undefined ||
    !NUMBER_PATTERN.test(attempt) ||
    names.length === 0 ||
    names.some((name) => name.trim() === '')
  ) {
    throw new Error(USAGE);
  }
  const path = `repos/${repo}/actions/runs/${runId}/attempts/${attempt}/jobs`;
  // Page by page, never `--paginate`: its `Link: rel="next"` URLs answered HTTP 502 on every re-run attempt
  // of run 50255658580, while the same pages asked for by number answered 200 (shyden-labs/repo-template#392).
  const readPage = (k: number): Job[] =>
    execFileSync(toolPath('gh'), ['api', `${path}?per_page=${PAGE_SIZE}&page=${k}`, '--jq', '.jobs[] | tojson'], { encoding: 'utf8' })
      .split('\n')
      .filter((line) => line.trim() !== '')
      .map((line) => JSON.parse(line) as Job);
  const read = (): Job[] => {
    const jobs: Job[] = [];
    for (let k = 1; ; k++) {
      const page = readPage(k);
      jobs.push(...page);
      if (page.length < PAGE_SIZE) return jobs;
    }
  };
  const jobs = await waitForJobs(read, names, sleep);
  write(jobs.map((job) => `${JSON.stringify(job)}\n`).join(''));
  return 0;
}

await runIfEntry(import.meta.url, main);
