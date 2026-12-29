import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { parse } from 'yaml';

/**
 * A cache saved by a pull request's run is kept for its merge ref, "can only be restored by re-runs of the pull
 * request" and "cannot be restored by the base branch or other pull requests"; runs restore "caches created in either
 * the current branch or the default branch" (GitHub Docs, "Dependency caching", "Restrictions for accessing a cache").
 * So the checks also run on each push to `main`, as GitHub's own starter CI does (actions/starter-workflows,
 * ci/node.js.yml: `push` and `pull_request` on the default branch), and every pull request restores what `main` saved
 * (shyden-labs/repo-template#522). The jobs that only mean something on a pull request run only there.
 */
interface Job {
  if?: string;
  concurrency?: { group?: string };
}
interface Workflow {
  on: Record<string, unknown>;
  jobs: Record<string, Job>;
}

const read = (file: string): Workflow => parse(readFileSync(`.github/workflows/${file}`, 'utf8')) as Workflow;
const pullRequest = read('pull-request.yml');
const checks = read('checks.yml');
const onlyOnPullRequests = "${{ github.event_name == 'pull_request' }}";

describe('the checks on main', () => {
  it('run on every push to main, so its caches are the ones each pull request restores', () => {
    expect(pullRequest.on.push).toEqual({ branches: ['main'] });
  });

  it('still run on every pull request, a retitled one included', () => {
    expect(pullRequest.on.pull_request).toEqual({ types: ['opened', 'reopened', 'edited', 'synchronize'] });
  });

  it.each(['checks', 'self-test'])('give a push to main its own %s group, apart from every pull request', (job) => {
    expect(pullRequest.jobs[job]?.concurrency?.group).toBe(`${job}-\${{ github.event.pull_request.number || github.ref }}`);
  });

  it("run the template's self-test only on pull requests: its caches are each run's own", () => {
    expect(pullRequest.jobs['self-test']?.if).toBe(onlyOnPullRequests);
  });

  it.each(['dependency-review', 'pr-title'])('run %s only on pull requests: a push has no base or title', (job) => {
    expect(checks.jobs[job]?.if).toBe(onlyOnPullRequests);
  });
});
