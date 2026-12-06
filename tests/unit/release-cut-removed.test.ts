import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';

/**
 * The release cut is gone (shyden-labs/repo-template#232 AC3; Shyden 2026-11-29, "One release
 * process"): a release is a tag on develop, and main moves only by the App's fast-forward after the
 * PROD deploy. Nothing of the cut is left to copy into a new project.
 */
describe('the release cut is gone', () => {
  it.each(['scripts/release-cut.ts', 'tests/unit/release-cut.test.ts', '.github/workflows/check-release-cut.yml', 'docs/release-cut.md'])(
    '%s no longer exists',
    (file) => {
      expect(existsSync(file)).toBe(false);
    },
  );

  it.each(['README.md', 'docs/release-process.md'])('%s names no release cut', (file) => {
    expect(readFileSync(file, 'utf8')).not.toMatch(/release[- ]cut/i);
  });
});
