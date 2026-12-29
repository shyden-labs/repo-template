import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

/**
 * A checkout that never finishes fails by name in minutes (shyden-labs/repo-template#512): one held a browsers.yml job
 * for its whole 30-minute limit and GitHub kept no log. 266 successful checkouts measured on 2026-12-29 took 11 s at most.
 */
const FOLDER = '.github/workflows';
const files = readdirSync(FOLDER).filter((file) => file.endsWith('.yml'));

interface Step {
  uses?: string;
  'timeout-minutes'?: number;
}
interface Job {
  'timeout-minutes'?: number;
  steps?: Step[];
}

// GitHub's limit for a job that names none (docs: jobs.<job_id>.timeout-minutes).
const DEFAULT_JOB_MINUTES = 360;

const checkouts = files.flatMap((file) => {
  const { jobs } = parse(readFileSync(`${FOLDER}/${file}`, 'utf8')) as { jobs: Record<string, Job> };
  return Object.entries(jobs).flatMap(([name, job]) =>
    (job.steps ?? [])
      .filter((step) => step.uses?.startsWith('actions/checkout@') ?? false)
      .map((step) => ({
        where: `${file} ${name}`,
        step: step['timeout-minutes'],
        job: job['timeout-minutes'] ?? DEFAULT_JOB_MINUTES,
      })),
  );
});

describe('every actions/checkout step', () => {
  it('is found in the workflows', () => {
    expect(checkouts.length).toBeGreaterThan(0);
  });

  it.each(checkouts)('in $where has a limit shorter than its job', ({ step, job }) => {
    expect(step).toBeDefined();
    expect(step).toBeLessThan(job);
  });
});
