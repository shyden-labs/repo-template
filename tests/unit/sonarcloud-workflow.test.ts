import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { parse } from 'yaml';

/**
 * SonarScanner CLI's automatic configuration ignores sonar.sources and sonar.tests (SonarQube Cloud docs, SonarScanner
 * CLI: "The scanner ignores them"), and SonarSource advises "keeping Scanner automatic configuration turned off for
 * projects that already have a set configuration" (announcement, community.sonarsource.com/t/189046, 2026-09-29).
 * The template sets each project's scope, so the scan turns it off on the command line, which "overrides the
 * project-level setting" (shyden-labs/repo-template#402).
 */
interface Step {
  name?: string;
  with?: { args?: string };
}

const workflow = parse(readFileSync('.github/workflows/sonarcloud.yml', 'utf8')) as {
  jobs: Record<string, { steps?: Step[] }>;
};
const scan = Object.values(workflow.jobs)
  .flatMap((job) => job.steps ?? [])
  .find((step) => step.name === 'Scan');
const args = (scan?.with?.args ?? '').split(/\s+/);

describe("sonarcloud.yml keeps the template's analysis scope", () => {
  it('turns the scanner automatic configuration off', () => {
    expect(args).toContain('-Dsonar.scanner.autoconfig.enabled=false');
  });

  it('still sets the sources and tests it scopes', () => {
    expect(scan?.with?.args).toContain('-Dsonar.sources=${{ inputs.sonar-sources }}');
    expect(scan?.with?.args).toContain('-Dsonar.tests=${{ inputs.sonar-tests }}');
  });
});

// Sonar reads coverage/lcov.info against its own checkout, so the report names only files git tracks: the cf
// CLI's generated types (workers/*/.cloudflare/, git-ignored) are left out (shyden-labs/repo-template#402 AC4).
describe('the coverage report Sonar reads', () => {
  it('leaves out the generated Cloudflare types', async () => {
    const { default: config } = await import('../../vitest.unit.config.ts');
    expect(config.test.coverage.exclude).toContain('**/.cloudflare/**');
  });
});
