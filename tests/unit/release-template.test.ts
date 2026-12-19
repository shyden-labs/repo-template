import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

/**
 * The template's own release publishes the lint package (shyden-labs/repo-template#391; Shyden, 2026-12-19: "maybe the library
 * release shouldn't skip the template. it should be part of it"). No pull request may run it, so its shape is pinned here.
 */
interface Job {
  if?: string;
  needs?: string | string[];
  uses?: string;
  with?: Record<string, unknown>;
  permissions?: Record<string, string>;
  steps?: { run?: string; with?: Record<string, unknown>; env?: Record<string, string> }[];
}
interface Workflow {
  on: Record<string, unknown>;
  permissions: Record<string, string>;
  jobs: Record<string, Job | undefined>;
}
const read = (name: string): Workflow => parse(readFileSync(`.github/workflows/${name}`, 'utf8')) as Workflow;

describe('release-template.yml', () => {
  const { on, permissions, jobs } = read('release-template.yml');

  it('starts on a release tag alone, and grants nothing by default', () => {
    expect(on).toEqual({ push: { tags: ['v*'] } });
    expect(permissions).toEqual({});
  });

  it('runs in the template only, should a project copy it', () => {
    expect(jobs.changed?.if).toBe('${{ github.event.repository.is_template }}');
  });

  it('first asks whether the package changed since the release before, with every tag fetched', () => {
    expect(jobs.changed?.permissions).toEqual({ contents: 'read' });
    expect(jobs.changed?.steps?.[0]?.with).toEqual({ 'fetch-depth': 0, 'persist-credentials': false });
    expect(jobs.changed?.steps?.at(-1)?.run).toBe(
      'node scripts/package-changed.ts packages/eslint-config "$GITHUB_REF_NAME" | tee -a "$GITHUB_OUTPUT"',
    );
  });

  it('then releases a changed package as any library, with no device to sign off', () => {
    expect(jobs.package?.needs).toBe('changed');
    expect(jobs.package?.if).toBe("${{ needs.changed.outputs.changed == 'true' }}");
    expect(jobs.package?.uses).toBe('$/.github/workflows/release-library.yml');
    expect(jobs.package?.with).toEqual({ 'working-directory': 'packages/eslint-config', 'device-signoff': false });
  });

  it('hands on exactly the permissions the library release asks for', () => {
    const asked = Object.values(read('release-library.yml').jobs).map((job) => job?.permissions ?? {});
    expect(Object.keys(jobs.package?.permissions ?? {}).sort()).toEqual([...new Set(asked.flatMap((one) => Object.keys(one)))].sort());
  });
});
