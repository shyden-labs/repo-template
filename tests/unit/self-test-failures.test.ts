import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parse } from 'yaml';
import { EXPECTED_FILE, main } from '../../scripts/self-test-failures.ts';

/**
 * A self-test case that must fail proves something only when it fails at the step it is about
 * (shyden-labs/repo-template#428): in run 50437351857 a job that failed while being set up counted as one.
 * GitHub is stood in; the list of cases is the real one.
 */
vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }));
vi.mock('../../scripts/tools.ts', () => ({ toolPath: (name: string) => `/fixed/${name}` }));
const gh = vi.mocked(execFileSync);

const ARGS = ['shyden-labs/demo', '50437351857', '1'];
const listed = JSON.parse(readFileSync(EXPECTED_FILE, 'utf8')) as Record<string, string[]>;

interface Listed {
  name: string;
  conclusion: string;
  steps: { name: string; conclusion: string }[];
}
const job = (name: string, conclusion: string, ...failed: string[]): Listed => ({
  name,
  conclusion,
  steps: [{ name: 'Install', conclusion: 'success' }, ...failed.map((step) => ({ name: step, conclusion: 'failure' }))],
});

describe('self-test-failures', () => {
  let run: Map<string, Listed>;
  let out: string[];

  beforeEach(() => {
    out = [];
    vi.spyOn(console, 'log').mockImplementation((line: string) => void out.push(line));
    run = new Map(Object.entries(listed).map(([name, steps]) => [name, job(`self-test / ${name}`, 'failure', ...steps)]));
    run.set('pass', job('self-test / pass / verify', 'success'));
    gh.mockReset();
    gh.mockImplementation((_file, args) => {
      const page = Number(/&page=(\d+)/.exec(String(args?.[1]))?.[1]);
      return [...run.values()]
        .slice((page - 1) * 30, page * 30)
        .map((one) => JSON.stringify(one))
        .join('\n');
    });
  });
  afterEach(() => vi.restoreAllMocks());

  it('passes a run whose every case failed at its own steps, saying how many', async () => {
    expect(await main(ARGS)).toBe(0);
    expect(out).toEqual([`All ${Object.keys(listed).length} cases that must fail did so at their own step, and nothing else failed.`]);
  });

  it.each([
    ['at another step', job('self-test / fail-lint / verify', 'failure', 'Unit tests'), "failed at 'Unit tests', expected 'Lint'"],
    ['before any of its steps', job('self-test / fail-lint / verify', 'failure'), "failed at no step, expected 'Lint'"],
    ['nowhere, because it passed', job('self-test / fail-lint / verify', 'success'), "ended success, expected a failure at 'Lint'"],
  ])('refuses a case that failed %s, naming it', async (_case, instead, message) => {
    run.set('fail-lint / verify', instead);
    expect(await main(ARGS)).toBe(1);
    expect(out).toEqual([`::error title=self-test assert-all::fail-lint / verify ${message}`]);
  });

  it('refuses a case that failed at only one of its two steps', async () => {
    run.set('lint-fail / workflow-lint', job('self-test / lint-fail / workflow-lint', 'failure', 'zizmor'));
    expect(await main(ARGS)).toBe(1);
    expect(out).toEqual([
      "::error title=self-test assert-all::lint-fail / workflow-lint failed at 'zizmor', expected 'GitHub's checker and shellcheck', 'zizmor'",
    ]);
  });

  it('refuses a failed self-test job that is not on the list', async () => {
    run.set('new', job('self-test / browsers-cold / browsers', 'failure', 'Set up job'));
    expect(await main(ARGS)).toBe(1);
    expect(out).toEqual([
      "::error title=self-test assert-all::browsers-cold / browsers failed at 'Set up job', and is not listed as a case that fails",
    ]);
  });

  it("leaves the run's own checks alone: they are required by name", async () => {
    run.set('own', job('checks / verify', 'failure', 'Lint'));
    expect(await main(ARGS)).toBe(0);
  });
});

describe('assert-all', () => {
  it('runs the check after reading the assert jobs', () => {
    const { jobs } = parse(readFileSync('.github/workflows/self-test.yml', 'utf8')) as {
      jobs: Record<string, { steps?: { run?: string }[] } | undefined>;
    };
    expect(jobs['assert-all']?.steps?.at(-1)?.run).toBe(
      'node scripts/self-test-failures.ts "$GITHUB_REPOSITORY" "$GITHUB_RUN_ID" "$GITHUB_RUN_ATTEMPT"',
    );
  });
});
