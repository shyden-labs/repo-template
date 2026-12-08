import { describe, it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';

/**
 * The title rule as checks.yml runs it: `node scripts/pr-title.ts` as its own process, with the title and author
 * in the environment (shyden-labs/repo-template#316). The unit tests call `main` directly; only a real process
 * proves the file runs itself when Node starts it (`runIfEntry`) and that its exit code reaches the step.
 * An integration test (shyden-labs/repo-template#327): it starts a process, so it never runs in the unit suite.
 */
function runTitleRule(env: Record<string, string>): { status: number | null; stderr: string } {
  const result = spawnSync(process.execPath, ['scripts/pr-title.ts'], {
    env: { PATH: process.env['PATH'] ?? '', ...env },
    encoding: 'utf8',
  });
  return { status: result.status, stderr: result.stderr };
}

describe('node scripts/pr-title.ts', () => {
  it('exits 0 and prints nothing for a title ending with its ticket', () => {
    expect(runTitleRule({ TITLE: 'feat: x (Refs shyden-labs/repo-template#1)', AUTHOR: 'ShydenMcM' })).toEqual({
      status: 0,
      stderr: '',
    });
  });

  it('exits 1 with an annotation naming the title when the ticket is missing', () => {
    const { status, stderr } = runTitleRule({ TITLE: 'feat: x', AUTHOR: 'ShydenMcM' });
    expect(status).toBe(1);
    expect(stderr).toContain('::error title=pull request title::"feat: x" has no ticket');
  });

  it('exits 0 for a Dependabot title with no ticket', () => {
    expect(runTitleRule({ TITLE: 'build(deps): bump x', AUTHOR: 'dependabot[bot]' })).toEqual({
      status: 0,
      stderr: '',
    });
  });

  it('exits 1 naming TITLE when the workflow passes no title', () => {
    const { status, stderr } = runTitleRule({ AUTHOR: 'ShydenMcM' });
    expect(status).toBe(1);
    expect(stderr).toContain('TITLE is not set');
  });
});
