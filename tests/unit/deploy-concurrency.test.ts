import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { parse } from 'yaml';

/**
 * One deploy at a time per environment, never cancelling a running one (the CI design, "One deploy at a time
 * per environment"; shyden-labs/repo-template#319). Every job that deploys, in deploy-test.yml and
 * promote-prod.yml, joins its environment's concurrency group with cancel-in-progress off, so a second
 * promotion queues behind the first. Reading a file is not a process or a connection, so this stays a unit test.
 */
interface Job {
  environment?: string;
  concurrency?: { group?: string; 'cancel-in-progress'?: boolean };
}
interface Workflow {
  jobs: Record<string, Job>;
}

const jobsOf = (file: string): Record<string, Job> => (parse(readFileSync(file, 'utf8')) as Workflow).jobs;

describe.each([
  ['.github/workflows/deploy-test.yml', 'deploy', '${{ inputs.environment }}'],
  ['.github/workflows/promote-prod.yml', 'deploy', '${{ inputs.prod-environment }}'],
  ['.github/workflows/promote-prod.yml', 'rollback', '${{ inputs.prod-environment }}'],
  ['.github/workflows/deploy-test-extension.yml', 'deploy', '${{ inputs.environment }}'],
  ['.github/workflows/promote-extension-prod.yml', 'deploy', '${{ inputs.prod-environment }}'],
  ['.github/workflows/promote-extension-prod.yml', 'rollback', '${{ inputs.prod-environment }}'],
])('%s, job %s', (file, name, environment) => {
  const job = jobsOf(file)[name];

  it('deploys in its environment', () => {
    expect(job?.environment).toBe(environment);
  });

  it('queues behind a running deploy to that environment, never cancelling it', () => {
    expect(job?.concurrency).toEqual({ group: `deploy-${environment}`, 'cancel-in-progress': false });
  });
});
