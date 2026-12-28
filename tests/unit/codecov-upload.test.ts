import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

/**
 * checks.yml's coverage upload (shyden-labs/repo-template#502). Measured 2026-12-28: one "socket hang up" while
 * fetching GitHub's OIDC token failed the required verify check on hands-on's PR 322 (run 52229641296), though every
 * test had passed. Shyden, the same day: the upload is tried again like a download, 30 s and then 60 s apart, each
 * failure warned by name, and the third failure still fails verify.
 */
interface Step {
  name?: string;
  id?: string;
  if?: string;
  uses?: string;
  run?: string;
  'continue-on-error'?: boolean;
  with?: Record<string, unknown>;
}
const workflow = parse(readFileSync('.github/workflows/checks.yml', 'utf8')) as { jobs: Record<string, { steps: Step[] }> };
const steps = Object.values(workflow.jobs).flatMap((job) => job.steps);
const uploads = steps.filter((step) => step.uses?.startsWith('codecov/codecov-action@') === true);
const byId = (id: string): Step | undefined => steps.find((step) => step.id === id);

describe("checks.yml's coverage upload", () => {
  it('tries the upload three times, with the same files, token and OIDC choice each time', () => {
    expect(uploads.map((step) => step.id)).toEqual(['codecov-1', 'codecov-2', 'codecov-3']);
    for (const upload of uploads) expect(upload.with).toEqual(uploads[0]?.with);
    expect(uploads[0]?.with?.['fail_ci_if_error']).toBe(true);
  });

  it('lets the first two tries fail, and the third fail the job', () => {
    expect(uploads.map((step) => step['continue-on-error'] === true)).toEqual([true, true, false]);
  });

  it('tries again only after a failed try', () => {
    expect(byId('codecov-2')?.if).toContain("steps.codecov-1.outcome == 'failure'");
    expect(byId('codecov-3')?.if).toContain("steps.codecov-2.outcome == 'failure'");
  });

  it.each([
    ['codecov-1', 1, 30],
    ['codecov-2', 2, 60],
  ])('warns by name after %s failed and pauses before the next try', (id, attempt, seconds) => {
    const pause = steps.find((step) => step.if?.includes(`steps.${id}.outcome == 'failure'`) === true && step.run !== undefined);
    expect(pause?.run).toContain(`::warning::Uploading coverage to Codecov, try ${attempt} of 3, failed`);
    expect(pause?.run).toContain(`sleep ${seconds}`);
  });
});
