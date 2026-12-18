import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { parse } from 'yaml';

/**
 * GitHub's auto-merge waits only for the checks the branch rules require, and merges at once where they require
 * none, so dependabot-automerge.yml turns it on only on a base branch that requires some
 * (shyden-labs/repo-template#409; found by shyden-labs/hands-on#89).
 */
interface Step {
  name?: string;
  env?: Record<string, string>;
  run?: string;
}
const { jobs } = parse(readFileSync('.github/workflows/dependabot-automerge.yml', 'utf8')) as {
  jobs: { automerge: { steps: Step[] } };
};
const merge = jobs.automerge.steps.find((step) => step.run?.includes('gh pr merge --auto'));

describe('dependabot-automerge.yml', () => {
  it("reads the base branch's rules", () => {
    expect(merge?.env).toMatchObject({ REPO: '${{ github.repository }}', BASE: '${{ github.event.pull_request.base.ref }}' });
    expect(merge?.run).toContain('gh api "repos/$REPO/rules/branches/$BASE"');
  });

  it('leaves before turning auto-merge on when they require no check', () => {
    const run = merge?.run ?? '';
    const guard = run.indexOf('required_status_checks');
    const leave = run.indexOf('exit 0');
    expect(guard).toBeGreaterThan(-1);
    expect(leave).toBeGreaterThan(guard);
    expect(run.indexOf('gh pr merge --auto')).toBeGreaterThan(leave);
  });
});
