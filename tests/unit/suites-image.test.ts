import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { parse } from 'yaml';

/**
 * The end-to-end suites against a preview and TEST need Chromium, Firefox and WebKit, and the runner has no
 * WebKit (shyden-labs/repo-template#456). A deploying job restores no cache, so each deploy job runs in visual.yml's
 * pinned Playwright image, which holds all three. It stays one job: the PROD gate reads TEST's soak from that job's
 * deployment record, so a failed suite must fail it. Reading a file is not a process or a connection, so this stays
 * a unit test.
 */
interface Step {
  name?: string;
  if?: string;
  run?: string;
  env?: Record<string, string>;
}
interface Job {
  container?: { image?: string; options?: string };
  steps: Step[];
}
const jobsOf = (file: string) => (parse(readFileSync(`.github/workflows/${file}`, 'utf8')) as { jobs: Record<string, Job> }).jobs;
const image = jobsOf('visual.yml')['visual']?.container?.image;
const CHECK = "The image is the locked Playwright's";

describe.each(['deploy-test.yml', 'deploy-preview.yml'])('%s', (file) => {
  const job = () => jobsOf(file)['deploy'];

  it("runs its deploy job in visual.yml's pinned Playwright image", () => {
    expect(image).toMatch(/@sha256:[0-9a-f]{64}$/);
    expect(job()?.container).toEqual({ image, options: '--init --ipc=host' });
  });

  it('checks that image against the locked Playwright before installing, when there are suites to run', () => {
    const steps = job()?.steps ?? [];
    const check = steps.findIndex((step) => step.name === CHECK);
    expect(check).toBeGreaterThanOrEqual(0);
    expect(check).toBeLessThan(steps.findIndex((step) => step.name === 'Install'));
    expect(steps[check]?.if).toBe("${{ inputs.suites-command != '' }}");
    expect(steps[check]?.env?.['PLAYWRIGHT_IMAGE']).toBe(image);
    expect(steps[check]?.run).toBe('node "$TEMPLATE_ROOT/scripts/playwright-image.ts" "$WORKING_DIRECTORY" "$PLAYWRIGHT_IMAGE"');
  });

  it('runs the suites as a step of that same job', () => {
    expect(job()?.steps.map((step) => step.name)).toContain('End-to-end and integration suites');
  });
});
