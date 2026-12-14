import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { parse } from 'yaml';

/**
 * The web release's workflows (shyden-labs/repo-template#313). Their real runs publish and deploy, which no
 * pull-request run may do (Shyden's ruling 2026-12-14, least privilege), so their shape is pinned here and their
 * first real run is measured in the shyden.co.uk pilot (shyden-labs/shyden.co.uk#1419). Reading a file is not a
 * process or a connection, so this stays a unit test.
 */
interface Step {
  id?: string;
  name?: string;
  uses?: string;
  if?: string;
  env?: Record<string, string>;
  run?: string;
}
interface Input {
  required?: boolean;
  default?: string;
}
interface Job {
  steps?: Step[];
}
interface Workflow {
  on: { workflow_call?: { inputs: Record<string, Input> } };
  jobs: Record<string, Job>;
}

const read = (file: string): Workflow => parse(readFileSync(file, 'utf8')) as Workflow;

describe('deploy-test.yml takes a release build when it is given a tag', () => {
  const workflow = read('.github/workflows/deploy-test.yml');
  const inputs = workflow.on.workflow_call?.inputs ?? {};
  const steps = workflow.jobs.deploy?.steps ?? [];
  const step = (match: (s: Step) => boolean): Step | undefined => steps.find(match);

  it.each(['tag', 'sha', 'asset-name'])('has the optional input %s, empty by default', (name) => {
    expect(inputs[name]?.required).not.toBe(true);
    expect(inputs[name]?.default).toBe('');
  });

  it.each(['artifact-id', 'sha256'])('no longer requires %s, which a release mode does not have', (name) => {
    expect(inputs[name]?.required).not.toBe(true);
  });

  it('refuses a call that names neither a build artifact nor a whole release', () => {
    const check = step((s) => s.id === 'source');
    expect(check?.env).toMatchObject({
      TAG: '${{ inputs.tag }}',
      SHA: '${{ inputs.sha }}',
      ASSET: '${{ inputs.asset-name }}',
      ARTIFACT_ID: '${{ inputs.artifact-id }}',
      SHA256: '${{ inputs.sha256 }}',
    });
    expect(steps.indexOf(check as Step)).toBeLessThan(steps.findIndex((s) => s.uses?.startsWith('actions/download-artifact@')));
  });

  it('takes the workflow artifact only without a tag', () => {
    expect(step((s) => s.uses?.startsWith('actions/download-artifact@') ?? false)?.if).toBe('${{ !inputs.tag }}');
  });

  it("takes the release's build, with GitHub's digest of it, only with a tag", () => {
    const release = step((s) => s.id === 'release');
    expect(release?.if).toBe('${{ inputs.tag }}');
    expect(release?.run).toContain('gh release download "$TAG"');
    expect(release?.run).toContain('.digest');
  });

  it("checks the build against the release's digest when there is one", () => {
    const check = step((s) => s.name === "Check the build's SHA-256");
    expect(check?.env?.EXPECTED).toBe('${{ inputs.tag && steps.release.outputs.sha256 || inputs.sha256 }}');
  });

  it("verifies the attestation against the tag's commit when there is one", () => {
    const verify = step((s) => s.name === "Verify the build's attestation");
    expect(verify?.env?.SOURCE).toBe('${{ inputs.tag && inputs.sha || github.sha }}');
    expect(verify?.run).toContain('--source-digest "$SOURCE"');
  });
});
