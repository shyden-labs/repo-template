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
  uses?: string;
  with?: { args?: string; path?: string; key?: string; 'restore-keys'?: string; scannerVersion?: string };
  env?: Record<string, string>;
  run?: string;
}

const workflow = parse(readFileSync('.github/workflows/sonarcloud.yml', 'utf8')) as {
  on: { workflow_call: { inputs: Record<string, { type?: string; default?: string; required?: boolean }> } };
  jobs: Record<string, { env?: Record<string, string>; steps?: Step[] }>;
};
const steps = Object.values(workflow.jobs).flatMap((job) => job.steps ?? []);
const scan = steps.find((step) => step.name === 'Scan');
const args = (scan?.with?.args ?? '').split(/\s+/);

describe("sonarcloud.yml keeps the template's analysis scope", () => {
  it('turns the scanner automatic configuration off', () => {
    expect(args).toContain('-Dsonar.scanner.autoconfig.enabled=false');
  });

  // Without these, the scan reported success on a failed quality gate, so the required check blocked nothing
  // (ShydenMcM/steadyhand#669, 2026-12-30; shyden-labs/repo-template#540). SonarQube Cloud: sonar.qualitygate.wait
  // "will fail the pipeline if the quality gate fails"; sonar.qualitygate.timeout is in seconds, default 300
  // (docs.sonarsource.com/sonarqube-cloud, "Parameters not settable in the UI", Quality gate).
  it('fails the scan when the quality gate fails', () => {
    expect(args).toContain('-Dsonar.qualitygate.wait=true');
    expect(args).toContain('-Dsonar.qualitygate.timeout=300');
  });

  // Images are not code: Sonar read PNG snapshots as source and test files and logged "Invalid character
  // encountered" (shyden-labs/repo-template#402 AC3; Shyden, 2026-12-19: "Yes, PNG files only"). SonarSource's
  // parameters are sonar.exclusions (source files) and sonar.test.exclusions (test files), docs.sonarsource.com,
  // "Excluding files based on patterns". The default is pinned exactly, so the list cannot grow quietly.
  // A project's own sonar.exclusions may name its test folders (Yawelo Idle's names tests/**), so the test list
  // is its own input: one list for both would drop those tests from the test analysis.
  it.each([
    ['sonar-exclusions', '-Dsonar.exclusions=${{ inputs.sonar-exclusions }}'],
    ['sonar-test-exclusions', '-Dsonar.test.exclusions=${{ inputs.sonar-test-exclusions }}'],
  ])('leaves PNG files out by default through %s', (input, arg) => {
    expect(workflow.on.workflow_call.inputs[input]).toMatchObject({ type: 'string', default: '**/*.png' });
    expect(scan?.with?.args).toContain(arg);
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

/**
 * The scan action looks for its scanner only in the runner's tool cache (`@actions/tool-cache`'s `find`, under
 * `sonar-scanner-cli/<version as SemVer>/<flavor>` with a `.complete` marker), which starts empty on every hosted job,
 * and calls no `@actions/cache`. It checks the GPG signature only of a scanner it downloads; one already in the tool
 * cache runs unchecked (read at its source, v9.0.0, shyden-labs/repo-template#469). So only the scanner zip is
 * cached, checked against the SHA-256 SonarSource publishes for it before it is put where the action looks, and
 * downloaded fresh on a mismatch; `~/.sonar/cache` is not restored (Shyden, 2026-12-26: "Cache + SHA-256 check").
 */
describe('the Sonar scan restores only its scanner, checked by SHA-256', () => {
  const env = Object.values(workflow.jobs).find((job) => job.steps?.includes(scan as Step))?.env ?? {};
  const index = (name: string) => steps.findIndex((step) => step.name === name);
  const cache = steps[index('Restore the Sonar scanner')];
  const check = steps[index('Check the Sonar scanner and put it where the scan finds it')];

  it('pins the scanner version and its SHA-256 from SonarSource', () => {
    expect(env.SONAR_SCANNER_VERSION).toBe('8.5.0.16571');
    expect(env.SONAR_SCANNER_SHA256).toBe('62a200079f5ed38682e59ce5fb507f75b7a3c8dd672cfaf647be15a2406422cd');
  });

  it('caches only the scanner zip, under a key naming its version and platform', () => {
    expect(cache?.uses).toBe('actions/cache@v6.1.0');
    expect(cache?.with?.path?.trim()).toBe(
      '${{ runner.temp }}/sonar-scanner/sonar-scanner-cli-${{ env.SONAR_SCANNER_VERSION }}-linux-x64.zip',
    );
    expect(cache?.with?.key).toBe('sonar-scanner-cli-${{ env.SONAR_SCANNER_VERSION }}-linux-x64');
    expect(cache?.with?.['restore-keys']).toBeUndefined();
  });

  it('restores nothing from ~/.sonar/cache or the tool cache', () => {
    const paths = steps.map((step) => step.with?.path ?? '').join('\n');
    expect(paths).not.toContain('.sonar/cache');
    expect(paths).not.toContain('tool_cache');
  });

  it('checks the zip after the restore and before the scan', () => {
    expect(index('Restore the Sonar scanner')).toBeGreaterThan(-1);
    expect(index('Check the Sonar scanner and put it where the scan finds it')).toBeGreaterThan(index('Restore the Sonar scanner'));
    expect(index('Scan')).toBeGreaterThan(index('Check the Sonar scanner and put it where the scan finds it'));
  });

  it('deletes a cached zip that fails the check and downloads it fresh, tried again on a failed download', () => {
    const run = check?.run ?? '';
    expect(run).toContain('echo "$SONAR_SCANNER_SHA256  $zip" | sha256sum --check --status');
    expect(run).toContain('rm -f "$zip"');
    expect(run).toContain('for attempt in 1 2 3; do');
    expect(run).toContain('curl --proto \'=https\' --fail --silent --show-error --location --output "$zip" "$url" && break');
    expect(run).toContain('sleep 15');
  });

  it('fails naming both hashes when a fresh download fails the check', () => {
    expect(check?.run ?? '').toContain("The downloaded Sonar scanner's SHA-256 is $actual, not the pinned $SONAR_SCANNER_SHA256");
  });

  it('puts only a checked scanner where the action looks for it', () => {
    const run = check?.run ?? '';
    expect(run).toContain(
      'tool="$RUNNER_TOOL_CACHE/sonar-scanner-cli/${SONAR_SCANNER_VERSION%.*}-build.${SONAR_SCANNER_VERSION##*.}/linux-x64"',
    );
    expect(run).toContain('touch "$tool.complete"');
    expect(run.indexOf('touch "$tool.complete"')).toBeGreaterThan(run.lastIndexOf('sha256sum'));
  });

  it('runs the scan with the pinned scanner version', () => {
    expect(scan?.with?.scannerVersion).toBe('${{ env.SONAR_SCANNER_VERSION }}');
  });
});

// Dependabot moves the scan action's tag but not the scanner pinned above, so the job compares the pin with the
// action's own sonar-scanner-version file, on the runner since the job started (shyden-labs/repo-template#479).
describe("the pinned Sonar scanner matches the scan action's own", () => {
  const name = "The pinned Sonar scanner matches the scan action's own";
  const index = (step: string) => steps.findIndex((s) => s.name === step);
  const run = steps[index(name)]?.run ?? '';

  it('is checked before the scanner is restored', () => {
    expect(index(name)).toBeGreaterThan(-1);
    expect(index(name)).toBeLessThan(index('Restore the Sonar scanner'));
  });

  it("reads exactly one copy of the action's sonar-scanner-version file on the runner", () => {
    expect(run).toContain('files=("$GITHUB_WORKSPACE"/../../_actions/SonarSource/sonarqube-scan-action/*/sonar-scanner-version)');
    expect(run).toContain('if [ "${#files[@]}" != 1 ]; then');
  });

  it('takes the version and the linux-x64 SHA-256 from that file', () => {
    expect(run).toContain('version="$(sed -n \'s/^sonar-scanner-version=//p\' "${files[0]}")"');
    expect(run).toContain('sha="$(sed -n \'s/^sonar-scanner-sha-linux-x64=//p\' "${files[0]}")"');
  });

  it('fails naming both versions and both SHA-256 values when either differs', () => {
    expect(run).toContain('if [ "$version" != "$SONAR_SCANNER_VERSION" ] || [ "$sha" != "$SONAR_SCANNER_SHA256" ]; then');
    expect(run).toContain(
      'The pinned Sonar scanner is $SONAR_SCANNER_VERSION (SHA-256 $SONAR_SCANNER_SHA256), but the scan action names $version (SHA-256 $sha)',
    );
  });
});
