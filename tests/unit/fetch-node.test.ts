import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

/**
 * setup-node downloads Node with no second try, so one stalled download failed a project's whole run
 * (shyden-labs/repo-template#415). Every job therefore runs the template's fetch-node action first: setup-node then
 * finds the version in the runner's tool cache. A job that builds, publishes, deploys or holds a deploy credential (the sweep) restores no cache (zizmor's
 * cache-poisoning audit); every other job does (Shyden, 2026-12-13). Reading a file is not a process or a
 * connection, so this stays a unit test.
 */
interface Step {
  uses?: string;
  with?: Record<string, unknown>;
  'timeout-minutes'?: number;
}
const DIR = '.github/workflows';
const ACTION = '$/.github/actions/fetch-node';
const PUBLISHES = /^(?:build-release|deploy-|promote-|release-|sweep-|extension-dev)/;

const setups = readdirSync(DIR)
  .filter((file) => file.endsWith('.yml'))
  .flatMap((file) => {
    const { jobs } = parse(readFileSync(`${DIR}/${file}`, 'utf8')) as { jobs: Record<string, { steps?: Step[] }> };
    return Object.entries(jobs).flatMap(([job, { steps = [] }]) =>
      steps.flatMap((step, i) => (step.uses?.startsWith('actions/setup-node@') ? [{ file, job, step, before: steps[i - 1] }] : [])),
    );
  });

describe('every job that sets up Node', () => {
  it('is found', () => {
    expect(setups.map(({ file }) => file)).toEqual(expect.arrayContaining(['checks.yml', 'deploy-test.yml', 'visual.yml']));
  });

  it.each(setups)('$file, job $job fetches the same version first', ({ file, step, before }) => {
    expect(before?.uses).toBe(ACTION);
    expect(before?.with).toEqual({ 'node-version': step.with?.['node-version'], cache: PUBLISHES.test(file) ? 'false' : 'true' });
    expect(before?.['timeout-minutes']).toBe(6);
  });
});
