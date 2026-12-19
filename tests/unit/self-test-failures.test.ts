import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { wrongFailures } from '../../scripts/self-test-failures.ts';

/**
 * A self-test case that must fail proves something only when it fails at the step it is about
 * (shyden-labs/repo-template#428): in run 50437351857 a job that never started its steps counted as one.
 */
const job = (name: string, conclusion: string, ...failed: string[]) => ({
  name: `self-test / ${name}`,
  status: 'completed',
  conclusion,
  steps: [{ name: 'Install', conclusion: 'success' }, ...failed.map((step) => ({ name: step, conclusion: 'failure' }))],
});
const expected = { 'fail-lint / verify': ['Lint'], 'lint-fail / workflow-lint': ['shellcheck', 'zizmor'] };
const good = [
  job('pass / verify', 'success'),
  job('fail-lint / verify', 'failure', 'Lint'),
  job('lint-fail / workflow-lint', 'failure', 'shellcheck', 'zizmor'),
];
const swap = (name: string, other: ReturnType<typeof job>) => good.map((one) => (one.name === `self-test / ${name}` ? other : one));

describe('wrongFailures', () => {
  it('finds nothing when every case failed at its own steps', () => {
    expect(wrongFailures(good, expected)).toEqual([]);
  });

  it('names a case that failed at another step', () => {
    const jobs = swap('fail-lint / verify', job('fail-lint / verify', 'failure', 'Unit tests'));
    expect(wrongFailures(jobs, expected)).toEqual(["fail-lint / verify failed at 'Unit tests', expected 'Lint'"]);
  });

  it('names a case that failed before any of its steps', () => {
    const jobs = swap('fail-lint / verify', job('fail-lint / verify', 'failure'));
    expect(wrongFailures(jobs, expected)).toEqual(["fail-lint / verify failed at no step, expected 'Lint'"]);
  });

  it('names a case that failed at only one of its steps', () => {
    const jobs = swap('lint-fail / workflow-lint', job('lint-fail / workflow-lint', 'failure', 'zizmor'));
    expect(wrongFailures(jobs, expected)).toEqual(["lint-fail / workflow-lint failed at 'zizmor', expected 'shellcheck', 'zizmor'"]);
  });

  it('names a case that did not fail', () => {
    const jobs = swap('fail-lint / verify', job('fail-lint / verify', 'success'));
    expect(wrongFailures(jobs, expected)).toEqual(["fail-lint / verify ended success, expected a failure at 'Lint'"]);
  });

  it('names a case that is not in the run', () => {
    expect(wrongFailures(good.slice(0, 2), expected)).toEqual(['lint-fail / workflow-lint is not in the run']);
  });

  it('names a failed self-test job the list does not expect', () => {
    const jobs = [...good, job('browsers-cold / browsers', 'failure')];
    expect(wrongFailures(jobs, expected)).toEqual(['browsers-cold / browsers failed at no step, and is not listed as a case that fails']);
  });

  it("leaves the run's own checks alone: they are required by name", () => {
    expect(wrongFailures([...good, { ...job('x', 'failure', 'Lint'), name: 'checks / verify' }], expected)).toEqual([]);
  });
});

describe('assert-all', () => {
  it('checks the failed cases against their list, after every assert job', () => {
    const { jobs } = parse(readFileSync('.github/workflows/self-test.yml', 'utf8')) as {
      jobs: Record<string, { steps?: { run?: string }[] } | undefined>;
    };
    expect(jobs['assert-all']?.steps?.map((step) => step.run ?? '').join('\n')).toContain(
      'node scripts/self-test-failures.ts "$GITHUB_REPOSITORY" "$GITHUB_RUN_ID" "$GITHUB_RUN_ATTEMPT"',
    );
  });
});
