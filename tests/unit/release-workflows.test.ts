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
  with?: Record<string, string>;
  run?: string;
}
interface Input {
  required?: boolean;
  default?: string;
}
interface Job {
  if?: string;
  environment?: string;
  concurrency?: Record<string, unknown>;
  needs?: string | string[];
  permissions?: Record<string, string>;
  uses?: string;
  with?: Record<string, string>;
  secrets?: Record<string, string>;
  steps?: Step[];
}
interface Workflow {
  on: {
    workflow_call?: { inputs: Record<string, Input>; secrets?: Record<string, { required?: boolean }> };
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
// A project with nothing to seed has no db:seed script; npm's --if-present then runs nothing and the release goes on
// (shyden-labs/repo-template#455). The self-test's TEST deploy with no data runs this same command.
const commandsFor = (environment: string, suites = true): Record<string, string> => ({
  'bookmark-command': `npm run db:bookmark -- ${environment}`,
  'migrate-command': `npm run db:migrate -- ${environment}`,
  'restore-command': `npm run db:restore -- ${environment}`,
  'deploy-command': `npm run deploy:release -- ${environment}`,
  ...(suites ? { 'seed-command': `npm run db:seed --if-present -- ${environment}` } : {}),
  'smoke-command': `npm run test:smoke -- ${environment}`,
  ...(suites ? { 'suites-command': `npm run test:suites -- ${environment}` } : {}),
});

// An extension's workflow runs the web one's shared steps unchanged, but titles its errors with its own name
// (shyden-labs/repo-template#427): these put the web name back, so that any other difference still fails.
const titledAs = <T>(web: string, own: string, part: T): T =>
  JSON.parse(JSON.stringify(part).replaceAll(`title=${own}::`, `title=${web}::`)) as T;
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
    expect(steps.indexOf(check as Step)).toBeLessThan(
      steps.findIndex((s) => s.run?.includes('/actions/artifacts/$ARTIFACT_ID/zip') ?? false),
    );
  });

  it('takes the workflow artifact only without a tag', () => {
    expect(step((s) => s.run?.includes('/actions/artifacts/$ARTIFACT_ID/zip') ?? false)?.if).toBe('${{ !inputs.tag }}');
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

// GitHub's docs (Reuse workflows, "Using inputs and secrets in a reusable workflow"): "The caller workflow must
// still pass the secret ... If the caller workflow doesn't pass an environment secret, the secret resolves to an
// empty string in the reusable workflow." Passed by name, not inherited: each job gets these two alone.
const cloudflare = {
  CLOUDFLARE_API_TOKEN: '${{ secrets.CLOUDFLARE_API_TOKEN }}',
  CLOUDFLARE_ACCOUNT_ID: '${{ secrets.CLOUDFLARE_ACCOUNT_ID }}',
};

// The self-test is itself a reusable workflow, so a secret passed by name inside it is looked up among those its
// own caller passed: pull-request.yml must hand it the fixture key (runs 50147231804 and 50148722989 read it empty without).
describe('pull-request.yml hands the self-test the fixture signing key', () => {
  const pullRequest = read('.github/workflows/pull-request.yml');
  const selfTest = read('.github/workflows/self-test.yml');

  it('passes it by name to the self-test job', () => {
    expect(pullRequest.jobs['self-test']?.secrets).toEqual({ CWS_SIGNING_KEY: '${{ secrets.CWS_SIGNING_KEY }}' });
  });

  it('is declared, optional, by the self-test', () => {
    expect(selfTest.on.workflow_call?.secrets).toEqual({
      CWS_SIGNING_KEY: expect.objectContaining({ required: false }) as unknown,
    });
  });
});

describe('release-web.yml, the tag entry workflow', () => {
  const workflow = read('.github/workflows/release-web.yml');
  const { gate, build, publish, test } = workflow.jobs;

  it("passes the test environment's Cloudflare credentials, by name, to the TEST deploy", () => {
    expect(test?.secrets).toEqual(cloudflare);
  });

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
    expect(runs(gate, 'node "$TEMPLATE_ROOT/scripts/release-gate.ts" "$GITHUB_REPOSITORY" "$GITHUB_SHA" --entry')).toHaveLength(1);
    expect(gate?.permissions).toEqual({ contents: 'read', checks: 'read', statuses: 'read', 'pull-requests': 'read' });
  });

  it('builds with build-release.yml from the npm-script contract', () => {
    expect(build?.uses).toBe('$/.github/workflows/build-release.yml');
    expect(build?.with).toEqual({ 'build-command': 'npm run release:build', 'artifact-path': 'release/build.tgz' });
    expect(build?.permissions).toEqual({ contents: 'read', actions: 'read', 'id-token': 'write', attestations: 'write' });
  });

  it('is the only job that writes contents, and it publishes for real', () => {
    expect(publish?.permissions).toEqual({ contents: 'write', actions: 'read' });
    for (const job of [gate, build, test]) expect(job?.permissions?.contents).toBe('read');
    const step = runs(publish, 'node "$TEMPLATE_ROOT/scripts/release-publish.ts"');
    expect(step).toHaveLength(1);
    expect(step[0]?.run).toContain('"$GITHUB_REF_NAME" build/build.tgz');
    expect(step[0]?.run).not.toContain('--dry-run');
    expect(step[0]?.env).toEqual({
      TEMPLATE_ROOT: '${{ steps.template.outputs.path }}',
      GH_TOKEN: '${{ github.token }}',
      GH_REPO: '${{ github.repository }}',
    });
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
    expect(runs(gate, 'node "$TEMPLATE_ROOT/scripts/release-gate.ts" "$GITHUB_REPOSITORY" "$GITHUB_SHA" --entry')).toHaveLength(1);
    expect(gate?.permissions).toEqual({ contents: 'read', checks: 'read', statuses: 'read', 'pull-requests': 'read' });
  });

  it('builds the zip with build-release.yml from the npm-script contract', () => {
    expect(build?.uses).toBe('$/.github/workflows/build-release.yml');
    expect(build?.with).toEqual({ 'build-command': 'npm run release:build', 'artifact-path': 'release/extension.zip' });
    expect(build?.permissions).toEqual({ contents: 'read', actions: 'read', 'id-token': 'write', attestations: 'write' });
  });

  it('is the only job that writes contents, and it publishes the zip for real', () => {
    expect(publish?.permissions).toEqual({ contents: 'write', actions: 'read' });
    for (const job of [gate, build, test]) expect(job?.permissions?.contents).toBe('read');
    const step = runs(publish, 'node "$TEMPLATE_ROOT/scripts/release-publish.ts"');
    expect(step).toHaveLength(1);
    expect(step[0]?.run).toContain('"$GITHUB_REF_NAME" build/extension.zip');
    expect(step[0]?.run).not.toContain('--dry-run');
    expect(step[0]?.env).toEqual({
      TEMPLATE_ROOT: '${{ steps.template.outputs.path }}',
      GH_TOKEN: '${{ github.token }}',
      GH_REPO: '${{ github.repository }}',
    });
  });

  it('restores no cache in the job that publishes', () => {
    const setup = (publish?.steps ?? []).find((s) => s.uses?.startsWith('actions/setup-node@')) as Step & {
      with?: Record<string, unknown>;
    };
    expect(setup.with?.['package-manager-cache']).toBe(false);
    expect((publish?.steps ?? []).some((s) => s.uses?.startsWith('actions/cache'))).toBe(false);
  });

  it('uploads the same zip to the TEST item with deploy-test-extension.yml, with no database commands', () => {
    expect(test?.uses).toBe('$/.github/workflows/deploy-test-extension.yml');
    expect(test?.with).toEqual({
      'artifact-id': '${{ needs.build.outputs.artifact-id }}',
      sha256: '${{ needs.build.outputs.sha256 }}',
      environment: 'test',
      'deploy-command': 'npm run deploy:release -- test',
      'smoke-command': 'npm run test:smoke -- test',
    });
    // id-token: write lets the deploy job sign in to Google keylessly; only the extension's deploys grant it.
    expect(test?.permissions).toEqual({ contents: 'read', actions: 'read', attestations: 'read', 'id-token': 'write' });
  });

  // GitHub's docs (Reuse workflows, "Using inputs and secrets in a reusable workflow"): "The caller workflow must
  // still pass the secret ... If the caller workflow doesn't pass an environment secret, the secret resolves to an
  // empty string in the reusable workflow." Passed by name, not inherited: the job gets that secret alone.
  it("passes the test environment's signing key, by name, to the TEST deploy", () => {
    expect(test?.secrets).toEqual({ CWS_SIGNING_KEY: '${{ secrets.CWS_SIGNING_KEY }}' });
  });
});

// An extension's TEST deploy: deploy-test.yml's steps up to the attestation, unchanged, then Google's keyless
// sign-in and the upload. Its own file, so that only an extension's deploy job holds id-token: write (Shyden's
// ruling 2026-12-17; GitHub's least-privilege hardening guide). shyden-labs/repo-template#318.
describe('deploy-test-extension.yml, the extension TEST deploy', () => {
  const workflow = read('.github/workflows/deploy-test-extension.yml');
  const web = read('.github/workflows/deploy-test.yml');
  const inputs = workflow.on.workflow_call?.inputs ?? {};
  const deploy = workflow.jobs.deploy;
  const steps = deploy?.steps ?? [];
  const named = (name: string): Step | undefined => steps.find((s) => s.name === name);
  const google = steps.find((s) => s.uses?.startsWith('google-github-actions/auth@'));
  const store = {
    CWS_ACCESS_TOKEN: '${{ steps.google.outputs.access_token }}',
    CWS_PUBLISHER_ID: '${{ vars.CWS_PUBLISHER_ID }}',
    CWS_ITEM_ID: '${{ vars.CWS_ITEM_ID }}',
  };

  it("takes deploy-test.yml's inputs, less the data and suites commands", () => {
    const data = ['bookmark-command', 'migrate-command', 'restore-command', 'seed-command', 'suites-command'];
    const expected = Object.fromEntries(Object.entries(web.on.workflow_call?.inputs ?? {}).filter(([name]) => !data.includes(name)));
    expect(inputs).toEqual(expected);
  });

  it('grants nothing by default, and the deploy job only what it needs', () => {
    expect(workflow.permissions).toEqual({});
    expect(deploy?.permissions).toEqual({ contents: 'read', actions: 'read', attestations: 'read', 'id-token': 'write' });
  });

  it("records the deployment in the caller's environment, one deploy at a time, never cancelled", () => {
    expect(deploy?.environment).toBe('${{ inputs.environment }}');
    // deploy-<environment> unless the call names a group (shyden-labs/repo-template#473).
    expect(deploy?.concurrency).toEqual({
      group: "${{ inputs.concurrency-group || format('deploy-{0}', inputs.environment) }}",
      'cancel-in-progress': false,
      queue: 'max',
    });
  });

  it("runs deploy-test.yml's steps unchanged up to the attestation", () => {
    const webSteps = web.jobs.deploy?.steps ?? [];
    const through = webSteps.findIndex((s) => s.name === "Verify the build's attestation") + 1;
    expect(through).toBeGreaterThan(0);
    expect(titledAs('deploy-test', 'deploy-test-extension', steps.slice(0, through))).toEqual(webSteps.slice(0, through));
  });

  it("signs in to Google keylessly, with the store's scope, only when the environment names a provider", () => {
    expect(google?.uses).toMatch(/^google-github-actions\/auth@v\d+\.\d+\.\d+$/);
    expect(google?.id).toBe('google');
    expect(google?.if).toBe("${{ vars.GCP_WORKLOAD_IDENTITY_PROVIDER != '' }}");
    expect(google?.with).toEqual({
      workload_identity_provider: '${{ vars.GCP_WORKLOAD_IDENTITY_PROVIDER }}',
      service_account: '${{ vars.GCP_SERVICE_ACCOUNT }}',
      token_format: 'access_token',
      access_token_scopes: 'https://www.googleapis.com/auth/chromewebstore',
      create_credentials_file: 'false',
    });
    expect(steps.indexOf(google as Step)).toBe(steps.findIndex((s) => s.name === "Verify the build's attestation") + 1);
  });

  it('declares the signing key as an optional secret, since without it the zip goes as built', () => {
    expect(workflow.on.workflow_call?.secrets).toEqual({
      CWS_SIGNING_KEY: expect.objectContaining({ required: false }) as unknown,
    });
  });

  it('signs the build into a CRX with the environment key just before the upload, and deletes the key', () => {
    const sign = named('Sign the build into a CRX');
    expect(sign?.env).toEqual({ CWS_SIGNING_KEY: '${{ secrets.CWS_SIGNING_KEY }}' });
    expect(sign?.run).toContain('if [ -z "$CWS_SIGNING_KEY" ]; then');
    expect(sign?.run).toContain('trap \'rm -f "$work/key.pem"\' EXIT');
    expect(sign?.run).toContain('(umask 077 && printf \'%s\\n\' "$CWS_SIGNING_KEY" > "$work/key.pem")');
    expect(sign?.run).toContain('google-chrome --no-message-box --pack-extension="$work/extension" --pack-extension-key="$work/key.pem"');
    expect(sign?.run).toContain('echo "BUILD=$work/extension.crx" >> "$GITHUB_ENV"');
    expect(steps.indexOf(sign as Step)).toBe(steps.findIndex((s) => s.name === 'Deploy') - 1);
  });

  it('uploads, then smokes, with the store credentials and no Cloudflare ones', () => {
    const upload = named('Deploy');
    const smoke = named('Smoke');
    expect(upload?.id).toBe('deploy');
    expect(upload?.env).toEqual({
      ...store,
      TEMPLATE_ROOT: '${{ steps.template.outputs.path }}',
      RELEASE_TAG: '${{ inputs.tag || github.ref_name }}',
      DEPLOY_COMMAND: '${{ inputs.deploy-command }}',
    });
    expect(upload?.run).toContain('bash -c "$DEPLOY_COMMAND"');
    expect(upload?.run).toContain('echo "deployed=true" >> "$GITHUB_OUTPUT"');
    expect(smoke?.env).toEqual({
      ...store,
      TEMPLATE_ROOT: '${{ steps.template.outputs.path }}',
      RELEASE_TAG: '${{ inputs.tag || github.ref_name }}',
      SMOKE_COMMAND: '${{ inputs.smoke-command }}',
    });
    expect(smoke?.run).toBe('bash -c "$SMOKE_COMMAND"');
    expect(steps.slice(-2)).toEqual([upload, smoke]);
  });

  it('reports whether the zip was uploaded', () => {
    expect(workflow.on.workflow_call).toHaveProperty('outputs.deployed.value', '${{ jobs.deploy.outputs.deployed }}');
  });
});

describe('promote-web.yml, promotion and the candidate put back on TEST', () => {
  const workflow = read('.github/workflows/promote-web.yml');
  const { commit, promote, ...rest } = workflow.jobs;
  const markLatest = rest['mark-latest'];
  const { candidate, redeploy } = rest;

  it("passes each environment's Cloudflare credentials, by name, to the PROD promotion and the TEST redeploy", () => {
    expect(promote?.secrets).toEqual(cloudflare);
    expect(redeploy?.secrets).toEqual(cloudflare);
  });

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
    expect(runs(candidate, 'node "$TEMPLATE_ROOT/scripts/release-gate.ts" "$GITHUB_REPOSITORY" --candidate-after "$TAG"')).toHaveLength(1);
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

// An extension's PROD promotion: promote-prod.yml's gate and its deploy steps up to the attestation, unchanged,
// then Google's keyless sign-in, the CRX signed with the environment's key, the upload and the smoke. A failed
// smoke rolls back through the store's own API, which keeps earlier versions, so no build is redeployed. Its own
// file, so that only an extension's PROD jobs hold id-token: write (Shyden's ruling 2026-12-17; GitHub's
// least-privilege hardening guide). shyden-labs/repo-template#318, Task B4 step 3.
describe('promote-extension-prod.yml, the extension PROD promotion', () => {
  const workflow = read('.github/workflows/promote-extension-prod.yml');
  const web = read('.github/workflows/promote-prod.yml');
  const testDeploy = read('.github/workflows/deploy-test-extension.yml');
  const inputs = workflow.on.workflow_call?.inputs ?? {};
  const { gate, deploy, rollback } = workflow.jobs;
  const steps = deploy?.steps ?? [];
  const rollbackSteps = rollback?.steps ?? [];
  const named = (list: Step[], name: string): Step | undefined => list.find((s) => s.name === name);
  const store = {
    CWS_ACCESS_TOKEN: '${{ steps.google.outputs.access_token }}',
    CWS_PUBLISHER_ID: '${{ vars.CWS_PUBLISHER_ID }}',
    CWS_ITEM_ID: '${{ vars.CWS_ITEM_ID }}',
  };
  const googleOf = (list: Step[]): Step | undefined => list.find((s) => s.uses?.startsWith('google-github-actions/auth@'));
  const testGoogle = googleOf(testDeploy.jobs.deploy?.steps ?? []);

  it("takes promote-prod.yml's inputs less the data commands, with the store's rollback command required", () => {
    const data = ['bookmark-command', 'migrate-command', 'restore-command'];
    const expected = Object.fromEntries(Object.entries(web.on.workflow_call?.inputs ?? {}).filter(([name]) => !data.includes(name)));
    expect(Object.keys(inputs)).toEqual([...Object.keys(expected), 'rollback-command']);
    for (const name of Object.keys(expected)) expect(inputs[name], name).toEqual(expected[name]);
    expect(inputs['rollback-command']).toEqual(expect.objectContaining({ required: true }) as unknown);
  });

  it('declares the signing key as an optional secret and no Cloudflare ones', () => {
    expect(workflow.on.workflow_call?.secrets).toEqual({
      CWS_SIGNING_KEY: expect.objectContaining({ required: false }) as unknown,
    });
    expect(JSON.stringify(workflow)).not.toMatch(/CLOUDFLARE_/);
  });

  it("grants nothing by default, and runs promote-prod.yml's gate unchanged", () => {
    expect(workflow.permissions).toEqual({});
    expect(Object.keys(workflow.jobs)).toEqual(['gate', 'deploy', 'rollback']);
    expect(gate).toEqual(web.jobs.gate);
  });

  it("deploys after the gate in the PROD environment, with promote-prod.yml's permissions and Google's sign-in", () => {
    expect(deploy?.needs).toBe('gate');
    expect(deploy?.environment).toBe('${{ inputs.prod-environment }}');
    expect(deploy?.permissions).toEqual({ ...web.jobs.deploy?.permissions, 'id-token': 'write' });
  });

  it("runs promote-prod.yml's deploy steps unchanged up to the attestation", () => {
    const webSteps = web.jobs.deploy?.steps ?? [];
    const through = webSteps.findIndex((s) => s.name === "Verify the build's attestation") + 1;
    expect(through).toBeGreaterThan(0);
    expect(titledAs('promote-prod', 'promote-extension-prod', steps.slice(0, through))).toEqual(webSteps.slice(0, through));
  });

  it('then signs in to Google, signs the CRX, uploads and smokes, as the TEST deploy does', () => {
    const through = steps.findIndex((s) => s.name === "Verify the build's attestation") + 1;
    const sign = named(steps, 'Sign the build into a CRX');
    const upload = named(steps, 'Deploy');
    const smoke = named(steps, 'Smoke');
    expect(steps.slice(through)).toEqual([googleOf(steps), sign, upload, smoke]);
    expect(googleOf(steps)).toEqual(testGoogle);
    expect(sign).toEqual(named(testDeploy.jobs.deploy?.steps ?? [], 'Sign the build into a CRX'));
    expect(upload?.id).toBe('deploy');
    expect(upload?.env).toEqual({
      ...store,
      TEMPLATE_ROOT: '${{ steps.template.outputs.path }}',
      RELEASE_TAG: '${{ inputs.tag }}',
      DEPLOY_COMMAND: '${{ inputs.deploy-command }}',
    });
    expect(upload?.run).toBe('bash -c "$DEPLOY_COMMAND"\necho "deployed=true" >> "$GITHUB_OUTPUT"\n');
    expect(smoke?.id).toBe('smoke');
    expect(smoke?.env).toEqual({
      ...store,
      TEMPLATE_ROOT: '${{ steps.template.outputs.path }}',
      SMOKE_COMMAND: '${{ inputs.smoke-command }}',
      RELEASE_TAG: '${{ inputs.tag }}',
    });
    expect(smoke?.run).toBe('bash -c "$SMOKE_COMMAND"\necho "promoted=true" >> "$GITHUB_OUTPUT"\n');
  });

  it('rolls back only after a live build failed its smoke, through the store, never redeploying a build', () => {
    expect(rollback?.needs).toBe('deploy');
    expect(rollback?.if).toBe(web.jobs.rollback?.if);
    expect(rollback?.environment).toBe('${{ inputs.prod-environment }}');
    expect(rollback?.permissions).toEqual({ contents: 'read', 'id-token': 'write' });
    const webSteps = web.jobs.rollback?.steps ?? [];
    const through = webSteps.findIndex((s) => s.name === 'The release to roll back to') + 1;
    expect(through).toBeGreaterThan(0);
    expect(rollbackSteps.slice(0, through)).toEqual(webSteps.slice(0, through));
    const command = named(rollbackSteps, "Roll back with the project's command");
    const smoke = named(rollbackSteps, 'Smoke');
    expect(rollbackSteps.slice(through)).toEqual([googleOf(rollbackSteps), command, smoke]);
    expect(googleOf(rollbackSteps)).toEqual(testGoogle);
    expect(command?.env).toEqual({
      ...store,
      TEMPLATE_ROOT: '${{ steps.template.outputs.path }}',
      ROLLBACK_COMMAND: '${{ inputs.rollback-command }}',
      ROLLBACK_TO: '${{ steps.target.outputs.tag }}',
    });
    expect(command?.run).toBe('bash -c "$ROLLBACK_COMMAND"');
    expect(smoke?.env).toEqual({
      ...store,
      TEMPLATE_ROOT: '${{ steps.template.outputs.path }}',
      SMOKE_COMMAND: '${{ inputs.smoke-command }}',
      TAG: '${{ steps.target.outputs.tag }}',
      RELEASE_TAG: '${{ steps.target.outputs.tag }}',
    });
    expect(smoke?.run).toBe(named(webSteps, 'Smoke')?.run);
  });

  it('reports whether the release went live, and the tag a failed smoke rolled back to', () => {
    expect(workflow.on.workflow_call).toHaveProperty('outputs.promoted.value', '${{ jobs.deploy.outputs.promoted }}');
    expect(workflow.on.workflow_call).toHaveProperty('outputs.rolled-back-to.value', '${{ jobs.rollback.outputs.tag }}');
  });
});

// promote-prod.yml redeploys a build to roll back; a store's own rollback lives in promote-extension-prod.yml.
describe('promote-prod.yml, the web PROD promotion', () => {
  const workflow = read('.github/workflows/promote-prod.yml');

  it('has no rollback command: a failed smoke redeploys the release marked latest', () => {
    expect(workflow.on.workflow_call?.inputs).not.toHaveProperty('rollback-command');
    expect(JSON.stringify(workflow)).not.toContain('rollback-command');
  });
});

// The extension kind's promotion, started by hand as promote-web.yml is: the same zip to the PROD item, then the
// release marked latest, then any newer candidate it replaced put back on the TEST item.
describe('promote-extension.yml, the extension promotion started by hand', () => {
  const workflow = read('.github/workflows/promote-extension.yml');
  const web = read('.github/workflows/promote-web.yml');
  const { commit, promote, ...rest } = workflow.jobs;
  const markLatest = rest['mark-latest'];
  const { candidate, redeploy } = rest;
  const signingKey = { CWS_SIGNING_KEY: '${{ secrets.CWS_SIGNING_KEY }}' };

  it('is started by hand with the tag to promote, and grants nothing by default', () => {
    expect(workflow.on).toEqual(web.on);
    expect(workflow.permissions).toEqual({});
  });

  it("runs promote-web.yml's jobs, its commit, mark-latest and candidate unchanged", () => {
    expect(Object.keys(workflow.jobs)).toEqual(Object.keys(web.jobs));
    expect(titledAs('promote-web', 'promote-extension', commit)).toEqual(web.jobs.commit);
    expect(markLatest).toEqual(web.jobs['mark-latest']);
    expect(candidate).toEqual(web.jobs.candidate);
  });

  it("promotes the zip through promote-extension-prod.yml with the project's npm scripts and the signing key", () => {
    expect(promote?.needs).toBe('commit');
    expect(promote?.uses).toBe('$/.github/workflows/promote-extension-prod.yml');
    expect(promote?.with).toEqual({
      tag: '${{ inputs.tag }}',
      sha: '${{ needs.commit.outputs.sha }}',
      'asset-name': 'extension.zip',
      'deploy-command': 'npm run deploy:release -- prod',
      'smoke-command': 'npm run test:smoke -- prod',
      'rollback-command': 'npm run rollback:release -- prod',
    });
    expect(promote?.permissions).toEqual({ ...web.jobs.promote?.permissions, 'id-token': 'write' });
    expect(promote?.secrets).toEqual(signingKey);
  });

  it('puts the candidate back on the TEST item from its release, only when there is one', () => {
    expect(redeploy?.needs).toBe('candidate');
    expect(redeploy?.if).toBe("${{ needs.candidate.outputs.tag != '' }}");
    expect(redeploy?.uses).toBe('$/.github/workflows/deploy-test-extension.yml');
    expect(redeploy?.with).toEqual({
      tag: '${{ needs.candidate.outputs.tag }}',
      sha: '${{ needs.candidate.outputs.sha }}',
      'asset-name': 'extension.zip',
      environment: 'test',
      'deploy-command': 'npm run deploy:release -- test',
      'smoke-command': 'npm run test:smoke -- test',
    });
    expect(redeploy?.permissions).toEqual({ contents: 'read', actions: 'read', attestations: 'read', 'id-token': 'write' });
    expect(redeploy?.secrets).toEqual(signingKey);
  });
});

// GitHub's CLI manual (gh attestation verify): "if your attestation was generated via a reusable workflow then that
// reusable workflow is the signer". A library calls release-library.yml from repo-template, which calls
// build-release.yml beside it, so the signer is repo-template's file at the called commit: GitHub's `job` context
// names it (Contexts reference: job.workflow_repository, job.workflow_sha), never `$GITHUB_REPOSITORY`, the caller
// (shyden-labs/repo-template#403).
describe("release-library.yml verifies the tarball against the template's own build-release.yml", () => {
  const stage = read('.github/workflows/release-library.yml').jobs.stage;
  const verify = (stage?.steps ?? []).find((s) => s.run?.includes('gh attestation verify'));

  it('names the signer from the job context of the called workflow', () => {
    expect(verify?.env?.SIGNER_REPOSITORY).toBe('${{ job.workflow_repository }}');
    expect(verify?.run).toContain('--signer-workflow "$SIGNER_REPOSITORY/.github/workflows/build-release.yml"');
  });

  it('pins the signer to the called commit', () => {
    expect(verify?.env?.SIGNER_SHA).toBe('${{ job.workflow_sha }}');
    expect(verify?.run).toContain('--signer-digest "$SIGNER_SHA"');
  });

  // The attestation's source is the commit the run built (GitHub's OIDC `sha` claim), the same in the build job.
  it('pins the source to the commit this run built', () => {
    expect(verify?.run).toContain('--source-digest "$GITHUB_SHA"');
  });

  it("never takes the caller's repository as the signer", () => {
    expect(verify?.run).not.toContain('--signer-workflow "$GITHUB_REPOSITORY');
  });
});

// A library with no prepack packs no build (shyden-labs/repo-template#405), so the stage job checks the tarball
// holds every file its package.json names, after the attestation and before anything is staged.
describe('release-library.yml refuses a tarball without the files its package.json names', () => {
  const steps = read('.github/workflows/release-library.yml').jobs.stage?.steps ?? [];
  const at = (needle: string): number => steps.findIndex((s) => s.run?.includes(needle));
  const check = at('scripts/package-files.ts');

  it('runs the template script on the tarball', () => {
    expect(steps[check]?.run).toContain('node "$TEMPLATE_ROOT/scripts/package-files.ts"');
    expect(steps[check]?.env?.TEMPLATE_ROOT).toBe('${{ steps.template.outputs.path }}');
  });

  it('checks after the attestation and before the stage', () => {
    expect(check).toBeGreaterThan(at('gh attestation verify'));
    expect(check).toBeLessThan(at('npm stage publish'));
  });
});

// A scoped package is staged private unless asked otherwise, and npm refuses a private one without a paid plan
// (measured 2026-12-27: E402 "You must sign up for private packages"; shyden-labs/repo-template#488). npm's
// "Creating and publishing scoped public packages": publish with --access public.
describe('release-library.yml stages a public package', () => {
  const steps = read('.github/workflows/release-library.yml').jobs.stage?.steps ?? [];

  it('passes --access public to npm stage publish', () => {
    expect(steps.find((s) => s.run?.includes('npm stage publish'))?.run).toMatch(/npm stage publish [^\n]*--access public/);
  });
});

// npm 11.21 prints `(staged with id <uuid>)`, and v0.6.0's release ended red reading only `(staged)`
// (shyden-labs/repo-template#504). The template's parser reads both and names the id in the notice.
describe("release-library.yml reads npm's staged line with the template's parser", () => {
  const stage = read('.github/workflows/release-library.yml').jobs.stage?.steps?.find((s) => s.id === 'stage');

  it('runs scripts/npm-staged.ts on the saved npm output and writes its lines to the step outputs', () => {
    expect(stage?.run).toContain('parsed="$(node "$TEMPLATE_ROOT/scripts/npm-staged.ts" "$RUNNER_TEMP/npm-stage.txt")" || exit 1');
    expect(stage?.run).toContain('echo "$parsed" >> "$GITHUB_OUTPUT"');
    expect(stage?.env?.TEMPLATE_ROOT).toBe('${{ steps.template.outputs.path }}');
  });

  it('keeps no pattern of its own for the staged line', () => {
    expect(stage?.run).not.toMatch(/staged\\?\)/);
  });

  it('names the staged id in its notice when npm gave one', () => {
    expect(stage?.run).toContain('Staged $staged${id:+ (id $id)}.');
  });
});

// A project's commands check the version they deploy and find against the tag, which is not the run's own when a
// promotion puts a newer candidate back on TEST (shyden-labs/repo-template#416).
describe('a web project command is told which tag it deploys', () => {
  it.each([
    ['deploy-test.yml', 'Deploy', '${{ inputs.tag || github.ref_name }}'],
    ['deploy-test.yml', 'Smoke', '${{ inputs.tag || github.ref_name }}'],
    ['promote-prod.yml', 'Deploy', '${{ inputs.tag }}'],
    ['promote-prod.yml', 'Smoke', '${{ inputs.tag }}'],
  ])('%s, step %s', (file, name, tag) => {
    const step = read(`.github/workflows/${file}`).jobs.deploy?.steps?.find((s) => s.name === name);
    expect(step?.env?.['RELEASE_TAG']).toBe(tag);
  });
});

describe('a project with nothing to seed (shyden-labs/repo-template#455)', () => {
  it("is proven by the self-test's TEST deploy with no data, running release-web's own seed command", () => {
    const selfTest = parse(readFileSync('.github/workflows/self-test.yml', 'utf8')) as Workflow;
    expect(selfTest.jobs['deploy-test-no-data']?.with?.['seed-command']).toBe('npm run db:seed --if-present -- test');
  });
});
