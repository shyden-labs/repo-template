import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import configNamed from '../fixtures/ci/browsers-config-named/playwright.desktop.config.mjs';
import configPass from '../fixtures/ci/browsers-pass/playwright.config.mjs';

/** The runner and the script of the real-browser check are the caller's (shyden-labs/repo-template#442). */
interface Step {
  name?: string;
  if?: string;
  id?: string;
  run?: string;
  env?: Record<string, string>;
  with?: Record<string, string>;
  'timeout-minutes'?: number;
}
interface Workflow {
  on: { workflow_call: { inputs: Record<string, { default: string } | undefined> } };
  jobs: { browsers: { 'runs-on': string; 'timeout-minutes': number; steps: Step[] } };
}
const { on, jobs } = parse(readFileSync('.github/workflows/browsers.yml', 'utf8')) as Workflow;
const { inputs } = on.workflow_call;
const named = (name: string): Step | undefined => jobs.browsers.steps.find((step) => step.name === name);

describe('browsers.yml', () => {
  it('runs on Linux unless the project names a runner', () => {
    expect(inputs['runner']?.default).toBe('ubuntu-26.04');
    expect(jobs.browsers['runs-on']).toBe('${{ inputs.runner }}');
  });

  it('runs test:browsers unless the project names a script', () => {
    expect(inputs['script']?.default).toBe('test:browsers');
    expect(named('Real-browser tests')).toMatchObject({ env: { SCRIPT: '${{ inputs.script }}' }, run: 'npm run "$SCRIPT"' });
  });

  // Measured 2026-12-28 (shyden-labs/repo-template#496): a hung test run on macOS ran into the job's limit and lost its
  // log. The longest real-browser step across the six projects was 670 s (hands-on's WebKit shard), so 17 minutes is
  // about 1.5 times that, the same as shyden.co.uk's globalTimeout; with setup and a worst-case install (3 tries of
  // 180 s and 2 pauses of 30 s, scripts/install-browsers.sh) it ends before the job's limit, so the step is named.
  it('gives the real-browser tests a limit of their own, inside the job limit after a worst-case install', () => {
    expect(named('Real-browser tests')?.['timeout-minutes']).toBe(17);
    const worstInstallMinutes = (3 * 180 + 2 * 30) / 60;
    expect(17 + worstInstallMinutes + 2).toBeLessThan(jobs.browsers['timeout-minutes']);
  });

  it("keeps each runner's browsers in a cache of their own, in Playwright's folder for its system", () => {
    const cache = named("Restore Playwright's browsers")?.with;
    expect(cache?.['path']).toBe("${{ runner.os == 'macOS' && '~/Library/Caches/ms-playwright' || '~/.cache/ms-playwright' }}");
    expect(cache?.['key']).toContain('playwright-${{ inputs.runner }}-');
  });

  it('installs the browsers a call names, kept apart in the cache, and every one when it names none (shyden-labs/repo-template#444)', () => {
    expect(inputs['browsers']?.default).toBe('');
    expect(named('Install the browsers')?.env).toMatchObject({ BROWSERS: '${{ inputs.browsers }}' });
    const key = named("Restore Playwright's browsers")?.with?.['key'];
    expect(key).toContain("${{ inputs.browsers && format('-{0}', inputs.browsers) || '' }}");
  });

  it("keeps two calls' failed results apart, and a call that names neither as before", () => {
    const step = named('What the results are called');
    expect(step?.env).toEqual({ RUNNER_LABEL: '${{ inputs.runner }}', SCRIPT: '${{ inputs.script }}' });
    expect(step?.run).toContain('name=browsers-results"');
    expect(step?.run).toContain('name=browsers-results-$RUNNER_LABEL-${SCRIPT//:/-}"');
    expect(named("The failed tests' results")?.with?.['name']).toBe('${{ steps.results.outputs.name }}');
  });

  it('reads no Playwright config when the call names its browsers, which are then all it installs (shyden-labs/repo-template#467)', () => {
    expect(named('The channels the suite names')?.if).toBe("${{ inputs.browsers == '' }}");
  });

  it('reads the config the call names, and playwright.config.* when it names none (shyden-labs/repo-template#467)', () => {
    expect(inputs['config']?.default).toBe('');
    const step = named('The channels the suite names');
    expect(step?.env).toMatchObject({ CONFIG: '${{ inputs.config }}' });
    expect(step?.run).toContain('if [ -n "$CONFIG" ]; then');
    expect(step?.run).toContain('No $CONFIG in ${PWD}');
    expect(step?.run).toContain('No playwright.config.{ts,mts,js,mjs,cjs} in ${PWD}');
  });

  // A step limit alone loses Playwright's reports: the runner kills it before it writes them. Its own globalTimeout,
  // under the step's 17 minutes, ends the run and keeps them (measured by hands-on, 2026-12-28, run 52222521783;
  // shyden-labs/repo-template#500).
  it.each([
    ['browsers-pass', configPass as { globalTimeout?: number }],
    ['browsers-config-named', configNamed as { globalTimeout?: number }],
  ])('the stand-in %s stops its own run 2 minutes inside the step limit', (_name, config) => {
    expect(config.globalTimeout).toBe(15 * 60 * 1000);
  });

  it('is told in the adopting guide that a suite stops itself inside the step limit (shyden-labs/repo-template#500)', () => {
    const guide = readFileSync('docs/adopting.md', 'utf8');
    expect(guide).toContain('sets `globalTimeout` to 15 minutes in its Playwright config');
  });

  it('is told in the adopting guide how a suite with another config name runs (shyden-labs/repo-template#467)', () => {
    const guide = readFileSync('docs/adopting.md', 'utf8');
    expect(guide).toContain('A suite whose Playwright config is not named `playwright.config.*` gives its file as `config`');
  });
});
