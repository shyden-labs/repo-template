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
  env?: Record<string, string>;
  run?: string;
}

const workflow = parse(readFileSync('.github/workflows/sonarcloud.yml', 'utf8')) as {
  on: { workflow_call: { inputs: Record<string, { type?: string; default?: string; required?: boolean }> } };
  jobs: Record<string, { steps?: Step[] }>;
};
const steps = Object.values(workflow.jobs).flatMap((job) => job.steps ?? []);
const scan = steps.find((step) => step.name === 'Scan');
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

// A project whose browser tests count in SonarCloud's coverage joins their report with the unit one in a job of its own,
// and names that artifact (shyden-labs/repo-template#437).
describe('the coverage artifact the scan reads', () => {
  it("is checks.yml's own unless the project names another", () => {
    const { type, default: name, required } = workflow.on.workflow_call.inputs['coverage-artifact'] ?? {};
    const upload = readFileSync('.github/workflows/checks.yml', 'utf8').includes(`name: ${name ?? ''}\n`);
    expect({ type, name, required, upload }).toEqual({ type: 'string', name: 'coverage-lcov', required: undefined, upload: true });
  });

  it('is the one downloaded, its name passed as data and never as script', () => {
    const download = steps.find((step) => step.name === 'Download the coverage report');
    expect(download?.env?.COVERAGE_ARTIFACT).toBe('${{ inputs.coverage-artifact }}');
    expect(download?.run).toContain('gh run download "$RUN_ID" --name "$COVERAGE_ARTIFACT" --dir "$COVERAGE_DIR"');
  });
});
