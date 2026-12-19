import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { parse } from 'yaml';

/**
 * Every self-test proof blocks a merge (shyden-labs/repo-template#408). A ruleset blocks only on the checks it
 * lists, and adding one is an admin step, so one job, `assert-all`, needs every `assert-*` job and is the one to
 * require. This keeps a new assert job from being left out of it.
 */
interface Job {
  needs?: string | string[];
  if?: string;
  steps?: { env?: Record<string, string>; run?: string }[];
}

const { jobs } = parse(readFileSync('.github/workflows/self-test.yml', 'utf8')) as { jobs: Record<string, Job | undefined> };
const all = jobs['assert-all'];

describe('assert-all', () => {
  it('needs every other assert job', () => {
    const asserts = Object.keys(jobs).filter((name) => name.startsWith('assert-') && name !== 'assert-all');
    expect(asserts.length).toBeGreaterThan(0);
    expect([all?.needs ?? []].flat().sort()).toEqual(asserts.sort());
  });

  it('runs even when one of them failed, since a skipped required check counts as passed', () => {
    expect(all?.if).toBe('${{ always() }}');
  });

  it('reads the results of all of them', () => {
    expect(all?.steps?.[0]?.env).toEqual({ NEEDS: '${{ toJSON(needs) }}' });
  });
});
