import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { parse } from 'yaml';

/**
 * One deploy at a time per environment, never cancelling a running one (the CI design, "One deploy at a time
 * per environment"; shyden-labs/repo-template#319). Every job that deploys, in deploy-test.yml and
 * promote-prod.yml, joins its environment's concurrency group with cancel-in-progress off, so a second
 * promotion queues behind the first. `queue: max` keeps every waiting deploy in line: by default GitHub keeps one
 * pending job per group and cancels it when a newer one queues (shyden-labs/repo-template#389; GitHub Docs,
 * "Control the concurrency of workflows and jobs"). Reading a file is not a process or a connection, so this stays a unit test.
 */
interface Job {
  environment?: string;
  concurrency?: { group?: string; 'cancel-in-progress'?: boolean; queue?: string };
}
interface Workflow {
  on?: { workflow_call?: { inputs?: Record<string, { type?: string; default?: string }> } };
  jobs: Record<string, Job & { uses?: string; with?: Record<string, string> }>;
}

const jobsOf = (file: string): Record<string, Job> => (parse(readFileSync(file, 'utf8')) as Workflow).jobs;

// PROD's queue is never overridable: these take no concurrency-group (shyden-labs/repo-template#473).
describe.each([
  ['.github/workflows/promote-prod.yml', 'deploy', '${{ inputs.prod-environment }}'],
  ['.github/workflows/promote-prod.yml', 'rollback', '${{ inputs.prod-environment }}'],
  ['.github/workflows/promote-extension-prod.yml', 'deploy', '${{ inputs.prod-environment }}'],
  ['.github/workflows/promote-extension-prod.yml', 'rollback', '${{ inputs.prod-environment }}'],
])('%s, job %s', (file, name, environment) => {
  const job = jobsOf(file)[name];

  it('deploys in its environment', () => {
    expect(job?.environment).toBe(environment);
  });

  it('queues behind every deploy to that environment, never cancelling a running or waiting one', () => {
    expect(job?.concurrency).toEqual({ group: `deploy-${environment}`, 'cancel-in-progress': false, queue: 'max' });
  });
});

// A TEST-side deploy queues on its environment unless the call names another group: the self-test's fixture
// cases deploy nothing real, so each run queues on its own and pull requests no longer wait for each other
// (shyden-labs/repo-template#473; GitHub Docs: a job's concurrency may read `inputs`).
const testSide = [
  '.github/workflows/deploy-test.yml',
  '.github/workflows/deploy-test-extension.yml',
  '.github/workflows/deploy-worker.yml',
];

describe.each(testSide)('%s, job deploy', (file) => {
  const workflow = parse(readFileSync(file, 'utf8')) as Workflow;
  const job = workflow.jobs['deploy'];

  it('deploys in its environment', () => {
    expect(job?.environment).toBe('${{ inputs.environment }}');
  });

  it('queues behind every deploy to that environment unless the call names a group, cancelling none (shyden-labs/repo-template#473)', () => {
    expect(workflow.on?.workflow_call?.inputs?.['concurrency-group']).toMatchObject({ type: 'string', default: '' });
    expect(job?.concurrency).toEqual({
      group: "${{ inputs.concurrency-group || format('deploy-{0}', inputs.environment) }}",
      'cancel-in-progress': false,
      queue: 'max',
    });
  });
});

describe('self-test.yml', () => {
  const calls = Object.entries((parse(readFileSync('.github/workflows/self-test.yml', 'utf8')) as Workflow).jobs).filter(([, job]) =>
    testSide.some((file) => job.uses === `$/${file}`),
  );

  it('calls the TEST-side deploy workflows', () => {
    expect(calls.length).toBeGreaterThan(0);
  });

  it.each(calls.map(([name]) => name))(
    'queues %s on its own run, never on another pull request (shyden-labs/repo-template#473)',
    (name) => {
      const job = calls.find(([n]) => n === name)?.[1];
      expect(job?.with?.['concurrency-group']).toBe('self-test-${{ github.run_id }}');
    },
  );
});

// A preview's deploy and its removal never overlap, and different previews never wait for each other
// (shyden-labs/repo-template#312).
describe.each([
  ['.github/workflows/deploy-preview.yml', 'deploy', '${{ needs.number.outputs.n }}'],
  ['.github/workflows/sweep-previews.yml', 'remove', '${{ matrix.n }}'],
])('%s, job %s', (file, name, n) => {
  const job = jobsOf(file)[name];

  it('acts in the DEV environment, one job at a time per preview, cancelling none', () => {
    expect(job?.environment).toBe('${{ inputs.environment }}');
    expect(job?.concurrency).toEqual({
      group: `preview-\${{ inputs.product }}-t${n}`,
      'cancel-in-progress': false,
      queue: 'max',
    });
  });
});
