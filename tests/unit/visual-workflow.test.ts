import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { parse } from 'yaml';

/**
 * visual.yml names its Playwright image twice: as the job's container, which no expression may choose (the
 * lockfile cannot check an image chosen at runtime, gh-actions-lock's troubleshooting), and as the first
 * step's PLAYWRIGHT_IMAGE, which scripts/playwright-image.ts checks against the locked @playwright/test
 * (shyden-labs/repo-template#333). This keeps the two the same literal, pinned by digest. Reading a file is
 * not a process or a connection, so this stays a unit test.
 */
interface Step {
  name?: string;
  env?: Record<string, string>;
}
interface Visual {
  jobs: { visual: { container: { image: string }; steps: Step[] } };
}

const visual = parse(readFileSync('.github/workflows/visual.yml', 'utf8')) as Visual;
const job = visual.jobs.visual;

describe('visual.yml', () => {
  it('runs in one literal image, pinned by digest', () => {
    expect(job.container.image).toMatch(/^mcr\.microsoft\.com\/playwright:v\d+\.\d+\.\d+-noble@sha256:[0-9a-f]{64}$/);
  });

  it('checks that very image against the lock in a step before anything installs', () => {
    const checked = job.steps.findIndex((step) => step.env?.['PLAYWRIGHT_IMAGE'] !== undefined);
    const install = job.steps.findIndex((step) => step.name === 'Install');
    expect(checked).toBeGreaterThanOrEqual(0);
    expect(checked).toBeLessThan(install);
    expect(job.steps[checked]?.env?.['PLAYWRIGHT_IMAGE']).toBe(job.container.image);
  });
});
