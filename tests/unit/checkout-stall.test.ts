import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

/**
 * actions/checkout tries a failed fetch three times, but git waits forever on a stalled one, so a stall ran into the
 * job's time limit instead (shyden-labs/repo-template#422; run 50389327924). Git's own low-speed limit makes a stall
 * fail, and checkout passes the job's environment on to git. Reading a file is not a process or a connection, so this
 * stays a unit test.
 */
interface Workflow {
  env?: Record<string, string>;
  jobs: Record<string, { steps?: { uses?: string }[] }>;
}
const DIR = '.github/workflows';
const read = (file: string): Workflow => parse(readFileSync(`${DIR}/${file}`, 'utf8')) as Workflow;
const checksOut = (file: string): boolean =>
  Object.values(read(file).jobs).some((job) => job.steps?.some((step) => step.uses?.startsWith('actions/checkout@')));
const files = readdirSync(DIR).filter((file) => file.endsWith('.yml') && checksOut(file));

describe('every workflow that checks code out', () => {
  it('is found', () => {
    expect(files).toEqual(expect.arrayContaining(['checks.yml', 'promote-prod.yml', 'self-test.yml']));
  });

  it.each(files)('%s gives up on a fetch under 1000 bytes a second for 30 seconds', (file) => {
    expect(read(file).env).toMatchObject({ GIT_HTTP_LOW_SPEED_LIMIT: '1000', GIT_HTTP_LOW_SPEED_TIME: '30' });
  });
});
