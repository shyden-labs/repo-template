import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

/**
 * GitHub's lockfile action downloads its program on every run and gives up at the first HTTP 403
 * (shyden-labs/repo-template#449), so the template fetches the program itself: from the cache, else in at most three
 * tries. GitHub's signed record of how it was built is checked before it runs.
 */
interface Step {
  name?: string;
  id?: string;
  if?: string;
  uses?: string;
  run?: string;
  env?: Record<string, string>;
  with?: Record<string, string>;
}
const DIR = '.github/workflows';
const ACTION = '.github/actions/fetch-actions-lock/action.yml';
const actionSteps = () => (parse(readFileSync(ACTION, 'utf8')) as { runs: { steps: Step[] } }).runs.steps;
const lintSteps = () =>
  (parse(readFileSync(`${DIR}/workflow-lint.yml`, 'utf8')) as { jobs: Record<string, { steps: Step[] }> }).jobs['workflow-lint']?.steps ??
  [];

describe('the lockfile check', () => {
  it.each(readdirSync(DIR).filter((file) => file.endsWith('.yml')))("%s does not use GitHub's action, which tries once", (file) => {
    expect(readFileSync(`${DIR}/${file}`, 'utf8')).not.toContain('uses: github/gh-actions-lock@');
  });

  it('fetches the program first, then checks every workflow and fails on a warning', () => {
    const steps = lintSteps();
    const check = steps.findIndex((step) => step.name === 'The workflow lockfile matches every workflow');
    expect(steps[check - 1]?.uses).toBe('$/.github/actions/fetch-actions-lock');
    expect(steps[check]?.run).toBe('"$LOCK" --verify --fail-on-warning');
    expect(steps[check]?.env?.['LOCK']).toBe(`\${{ steps.${steps[check - 1]?.id ?? ''}.outputs.path }}`);
  });

  it('runs even when an earlier check failed, so one run names every finding', () => {
    const steps = lintSteps();
    const check = steps.findIndex((step) => step.name === 'The workflow lockfile matches every workflow');
    for (const step of [steps[check - 1], steps[check]]) expect(step?.if).toContain('!cancelled()');
  });
});

describe('the fetch-actions-lock action', () => {
  it('finds the release, restores the cache, downloads, then proves who built it, in that order', () => {
    expect(actionSteps().map((step) => step.id)).toEqual(['release', 'cache', 'download', 'proof']);
  });

  it('keeps one cache entry per published program', () => {
    expect(actionSteps()[1]?.with?.['key']).toBe(
      'gh-actions-lock-${{ steps.release.outputs.version }}-${{ steps.release.outputs.digest }}',
    );
  });

  it("accepts only a program GitHub's own release workflow built from that version's tag", () => {
    expect(actionSteps()[3]?.run).toBe('bash "$GITHUB_ACTION_PATH/fetch-actions-lock.sh" prove "$LOCK" "$VERSION"');
    const script = readFileSync('.github/actions/fetch-actions-lock/fetch-actions-lock.sh', 'utf8');
    expect(script).toContain('gh attestation verify "$program" --repo github/gh-actions-lock');
    expect(script).toContain('--signer-workflow github/gh-actions-lock/.github/workflows/release.yml');
    expect(script).toContain('--source-ref "refs/tags/$version"');
  });
});
