import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { parse } from 'yaml';

/**
 * A new push stops the checks on a pull request's older commits (shyden-labs/repo-template#432; GitHub Docs, "Control
 * the concurrency of workflows and jobs"). Only a push cancels: a title edit starts a run on the same commit, and
 * cancelling the first would leave that commit with cancelled checks. The setting is on the jobs, not the workflow,
 * because a web project deploys its preview from this file too, and a deploy is never cancelled.
 */
interface Workflow {
  concurrency?: unknown;
  jobs: Record<string, { concurrency?: unknown }>;
}

const workflow = parse(readFileSync('.github/workflows/pull-request.yml', 'utf8')) as Workflow;

describe('pull-request.yml', () => {
  it.each(['checks', 'self-test'])('a push cancels the older %s of its own pull request, and an edit cancels none', (job) => {
    expect(workflow.jobs[job]?.concurrency).toEqual({
      group: `${job}-\${{ github.event.pull_request.number || github.ref }}`,
      'cancel-in-progress': "${{ github.event.action == 'synchronize' }}",
    });
  });

  it('cancels no whole run, since a project deploys its preview from this workflow', () => {
    expect(workflow.concurrency).toBeUndefined();
  });
});
