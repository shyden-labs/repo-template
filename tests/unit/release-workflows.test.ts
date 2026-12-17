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
  if?: string;
  needs?: string | string[];
  permissions?: Record<string, string>;
  uses?: string;
  with?: Record<string, string>;
  steps?: Step[];
}
interface Workflow {
  on: {
    workflow_call?: { inputs: Record<string, Input> };
    workflow_dispatch?: { inputs: Record<string, Input> };
    push?: { tags?: string[]; branches?: string[] };
  };
  permissions?: Record<string, string>;
  jobs: Record<string, Job>;
}

/** Every job and the steps that run a given command, so a test can say which job runs it. */
const runs = (job: Job | undefined, needle: string): Step[] => (job?.steps ?? []).filter((s) => s.run?.includes(needle));

/**
 * The project's commands, from the npm-script contract (docs/adopting.md). TEST and PROD run the same scripts,
 * each given its environment's name, so a script knows which Worker and database it acts on.
 */
const commandsFor = (environment: string, suites = true): Record<string, string> => ({
  'bookmark-command': `npm run db:bookmark -- ${environment}`,
  'migrate-command': `npm run db:migrate -- ${environment}`,
  'restore-command': `npm run db:restore -- ${environment}`,
  'deploy-command': `npm run deploy:release -- ${environment}`,
  ...(suites ? { 'seed-command': `npm run db:seed -- ${environment}` } : {}),
  'smoke-command': `npm run test:smoke -- ${environment}`,
  ...(suites ? { 'suites-command': `npm run test:suites -- ${environment}` } : {}),
});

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

describe('release-web.yml, the tag entry workflow', () => {
  const workflow = read('.github/workflows/release-web.yml');
  const { gate, build, publish, test } = workflow.jobs;

  it('starts on a v* tag and nothing else', () => {
    expect(workflow.on).toEqual({ push: { tags: ['v*'] } });
  });

  it('grants nothing by default', () => {
    expect(workflow.permissions).toEqual({});
  });

  it("is skipped in a template repository, so repo-template's own tags release nothing", () => {
    expect(gate?.if).toBe('${{ !github.event.repository.is_template }}');
  });

  it('runs gate, build, publish, then TEST, in that order', () => {
    expect(Object.keys(workflow.jobs)).toEqual(['gate', 'build', 'publish', 'test']);
    expect(build?.needs).toBe('gate');
    expect(publish?.needs).toBe('build');
    expect(test?.needs).toEqual(['build', 'publish']);
  });

  it("gates the tag's commit with the entry gate", () => {
    expect(runs(gate, 'node scripts/release-gate.ts "$GITHUB_REPOSITORY" "$GITHUB_SHA" --entry')).toHaveLength(1);
    expect(gate?.permissions).toEqual({ contents: 'read', checks: 'read', statuses: 'read', 'pull-requests': 'read' });
  });

  it('builds with build-release.yml from the npm-script contract', () => {
    expect(build?.uses).toBe('$/.github/workflows/build-release.yml');
    expect(build?.with).toEqual({ 'build-command': 'npm run release:build', 'artifact-path': 'release/build.tgz' });
    expect(build?.permissions).toEqual({ contents: 'read', 'id-token': 'write', attestations: 'write' });
  });

  it('is the only job that writes contents, and it publishes for real', () => {
    expect(publish?.permissions).toEqual({ contents: 'write', actions: 'read' });
    for (const job of [gate, build, test]) expect(job?.permissions?.contents).toBe('read');
    const step = runs(publish, 'node scripts/release-publish.ts');
    expect(step).toHaveLength(1);
    expect(step[0]?.run).toContain('"$GITHUB_REF_NAME" build/build.tgz');
    expect(step[0]?.run).not.toContain('--dry-run');
    expect(step[0]?.env).toEqual({ GH_TOKEN: '${{ github.token }}', GH_REPO: '${{ github.repository }}' });
  });

  it('restores no cache in the job that publishes', () => {
    const setup = (publish?.steps ?? []).find((s) => s.uses?.startsWith('actions/setup-node@')) as Step & {
      with?: Record<string, unknown>;
    };
    expect(setup.with?.['package-manager-cache']).toBe(false);
    expect((publish?.steps ?? []).some((s) => s.uses?.startsWith('actions/cache'))).toBe(false);
  });

  it("deploys the same build to TEST with the project's npm scripts", () => {
    expect(test?.uses).toBe('$/.github/workflows/deploy-test.yml');
    expect(test?.with).toEqual({
      'artifact-id': '${{ needs.build.outputs.artifact-id }}',
      sha256: '${{ needs.build.outputs.sha256 }}',
      environment: 'test',
      ...commandsFor('test'),
    });
    expect(test?.permissions).toEqual({ contents: 'read', actions: 'read', attestations: 'read' });
  });
});

// An extension's tag entry is the web kind's with the zip for the build and no database: the project's
// deploy:release and test:smoke scripts run chrome-web-store.ts upload and status against the TEST item, and the
// upload's own manifest check is the version check, before any store call (shyden-labs/repo-template#318).
describe('release-extension.yml, the extension tag entry workflow', () => {
  const workflow = read('.github/workflows/release-extension.yml');
  const { gate, build, publish, test } = workflow.jobs;

  it('starts on a v* tag and nothing else', () => {
    expect(workflow.on).toEqual({ push: { tags: ['v*'] } });
  });

  it('grants nothing by default', () => {
    expect(workflow.permissions).toEqual({});
  });

  it("is skipped in a template repository, so repo-template's own tags release nothing", () => {
    expect(gate?.if).toBe('${{ !github.event.repository.is_template }}');
  });

  it('runs gate, build, publish, then TEST, in that order', () => {
    expect(Object.keys(workflow.jobs)).toEqual(['gate', 'build', 'publish', 'test']);
    expect(build?.needs).toBe('gate');
    expect(publish?.needs).toBe('build');
    expect(test?.needs).toEqual(['build', 'publish']);
  });

  it("gates the tag's commit with the entry gate", () => {
    expect(runs(gate, 'node scripts/release-gate.ts "$GITHUB_REPOSITORY" "$GITHUB_SHA" --entry')).toHaveLength(1);
    expect(gate?.permissions).toEqual({ contents: 'read', checks: 'read', statuses: 'read', 'pull-requests': 'read' });
  });

  it('builds the zip with build-release.yml from the npm-script contract', () => {
    expect(build?.uses).toBe('$/.github/workflows/build-release.yml');
    expect(build?.with).toEqual({ 'build-command': 'npm run release:build', 'artifact-path': 'release/extension.zip' });
    expect(build?.permissions).toEqual({ contents: 'read', 'id-token': 'write', attestations: 'write' });
  });

  it('is the only job that writes contents, and it publishes the zip for real', () => {
    expect(publish?.permissions).toEqual({ contents: 'write', actions: 'read' });
    for (const job of [gate, build, test]) expect(job?.permissions?.contents).toBe('read');
    const step = runs(publish, 'node scripts/release-publish.ts');
    expect(step).toHaveLength(1);
    expect(step[0]?.run).toContain('"$GITHUB_REF_NAME" build/extension.zip');
    expect(step[0]?.run).not.toContain('--dry-run');
    expect(step[0]?.env).toEqual({ GH_TOKEN: '${{ github.token }}', GH_REPO: '${{ github.repository }}' });
  });

  it('restores no cache in the job that publishes', () => {
    const setup = (publish?.steps ?? []).find((s) => s.uses?.startsWith('actions/setup-node@')) as Step & {
      with?: Record<string, unknown>;
    };
    expect(setup.with?.['package-manager-cache']).toBe(false);
    expect((publish?.steps ?? []).some((s) => s.uses?.startsWith('actions/cache'))).toBe(false);
  });

  it('uploads the same zip to the TEST item, with no database commands', () => {
    expect(test?.uses).toBe('$/.github/workflows/deploy-test.yml');
    expect(test?.with).toEqual({
      'artifact-id': '${{ needs.build.outputs.artifact-id }}',
      sha256: '${{ needs.build.outputs.sha256 }}',
      environment: 'test',
      'deploy-command': 'npm run deploy:release -- test',
      'smoke-command': 'npm run test:smoke -- test',
    });
    expect(test?.permissions).toEqual({ contents: 'read', actions: 'read', attestations: 'read' });
  });
});

describe('promote-web.yml, promotion and the candidate put back on TEST', () => {
  const workflow = read('.github/workflows/promote-web.yml');
  const { commit, promote, ...rest } = workflow.jobs;
  const markLatest = rest['mark-latest'];
  const { candidate, redeploy } = rest;

  it('is started by hand with the tag to promote', () => {
    expect(Object.keys(workflow.on)).toEqual(['workflow_dispatch']);
    expect(workflow.on.workflow_dispatch?.inputs.tag?.required).toBe(true);
  });

  it('grants nothing by default', () => {
    expect(workflow.permissions).toEqual({});
  });

  it('runs commit, promote, mark-latest, candidate, then redeploy', () => {
    expect(Object.keys(workflow.jobs)).toEqual(['commit', 'promote', 'mark-latest', 'candidate', 'redeploy']);
    expect(promote?.needs).toBe('commit');
    expect(markLatest?.needs).toBe('promote');
    expect(candidate?.needs).toEqual(['promote', 'mark-latest']);
    expect(redeploy?.needs).toBe('candidate');
  });

  it("is skipped in a template repository, and reads the tag's commit only for a vX.Y.Z tag", () => {
    expect(commit?.if).toBe('${{ !github.event.repository.is_template }}');
    expect(commit?.permissions).toEqual({ contents: 'read' });
    const step = (commit?.steps ?? []).find((s) => s.id === 'commit');
    expect(step?.env?.TAG).toBe('${{ inputs.tag }}');
    expect(step?.run).toContain('^v[0-9]+\\.[0-9]+\\.[0-9]+$');
    expect(step?.run).toContain('gh api "repos/$GITHUB_REPOSITORY/commits/$TAG" --jq .sha');
  });

  it("promotes through promote-prod.yml with the project's npm scripts", () => {
    expect(promote?.uses).toBe('$/.github/workflows/promote-prod.yml');
    expect(promote?.with).toEqual({
      tag: '${{ inputs.tag }}',
      sha: '${{ needs.commit.outputs.sha }}',
      'asset-name': 'build.tgz',
      ...commandsFor('prod', false),
    });
    expect(Object.values(promote?.permissions ?? {}).every((access) => access === 'read')).toBe(true);
  });

  it('marks the release latest only once it is live, and is the only job that writes contents', () => {
    expect(markLatest?.if).toBe("${{ needs.promote.outputs.promoted == 'true' }}");
    expect(markLatest?.permissions).toEqual({ contents: 'write' });
    const step = (markLatest?.steps ?? []).find((s) => s.run?.includes('gh release edit'));
    expect(step?.run).toBe('gh release edit "$TAG" --prerelease=false --latest');
    expect(step?.env).toEqual({ GH_TOKEN: '${{ github.token }}', GH_REPO: '${{ github.repository }}', TAG: '${{ inputs.tag }}' });
    for (const job of [commit, candidate]) expect(job?.permissions?.contents).toBe('read');
  });

  it('names the candidate the promoted release replaced on TEST', () => {
    expect(candidate?.if).toBe("${{ needs.promote.outputs.promoted == 'true' }}");
    expect(runs(candidate, 'node scripts/release-gate.ts "$GITHUB_REPOSITORY" --candidate-after "$TAG"')).toHaveLength(1);
  });

  it('puts the candidate back on TEST from its release, only when there is one', () => {
    expect(redeploy?.if).toBe("${{ needs.candidate.outputs.tag != '' }}");
    expect(redeploy?.uses).toBe('$/.github/workflows/deploy-test.yml');
    expect(redeploy?.with).toEqual({
      tag: '${{ needs.candidate.outputs.tag }}',
      sha: '${{ needs.candidate.outputs.sha }}',
      'asset-name': 'build.tgz',
      environment: 'test',
      ...commandsFor('test'),
    });
    expect(redeploy?.permissions).toEqual({ contents: 'read', actions: 'read', attestations: 'read' });
  });
});
