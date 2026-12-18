import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { parse } from 'yaml';

/**
 * The TEST and PROD deploys hand the environment's Cloudflare credentials to the project's commands that act
 * on Cloudflare (bookmark, migrate, restore, deploy, seed), and no other step sees them: the smoke and the
 * suites test the deployed site over the web and need no Cloudflare access (shyden-labs/repo-template#356;
 * least privilege, GitHub's "Security hardening for GitHub Actions": give a secret only to the step that
 * needs it). The secrets are optional, so the self-test's dry runs pass with none. Reading a file is not a
 * process or a connection, so this stays a unit test.
 */
interface Step {
  name?: string;
  env?: Record<string, string>;
}
interface Workflow {
  on: { workflow_call: { secrets?: Record<string, { required?: boolean }> } };
  jobs: Record<string, { steps?: Step[] }>;
}

const SECRETS = ['CLOUDFLARE_API_TOKEN', 'CLOUDFLARE_ACCOUNT_ID'] as const;
const FILES = ['deploy-test.yml', 'promote-prod.yml', 'deploy-preview.yml', 'sweep-previews.yml', 'deploy-worker.yml'].map(
  (file) => `.github/workflows/${file}`,
);

const read = (file: string): Workflow => parse(readFileSync(file, 'utf8')) as Workflow;
const CLOUDFLARE_COMMANDS = ['BOOKMARK_COMMAND', 'MIGRATE_COMMAND', 'DEPLOY_COMMAND', 'SEED_COMMAND', 'CF_COMMAND'];
const runsCommand = (step: Step): boolean => Object.keys(step.env ?? {}).some((key) => CLOUDFLARE_COMMANDS.includes(key));
const stepsOf = (workflow: Workflow): Array<[string, Step]> =>
  Object.entries(workflow.jobs).flatMap(([job, { steps = [] }]) =>
    steps.map((step): [string, Step] => [`${job} / ${step.name ?? '(unnamed)'}`, step]),
  );

describe.each(FILES)('%s', (file) => {
  const workflow = read(file);

  it.each(SECRETS)('declares %s as an optional workflow_call secret', (secret) => {
    expect(workflow.on.workflow_call.secrets?.[secret]).toEqual({
      description: expect.any(String) as string,
      required: false,
    });
  });

  it('gives both secrets to every step that acts on Cloudflare', () => {
    const commandSteps = stepsOf(workflow).filter(([, step]) => runsCommand(step));
    expect(commandSteps.length).toBeGreaterThan(0);
    for (const [where, step] of commandSteps) {
      for (const secret of SECRETS) {
        expect(step.env?.[secret], `${where} lacks ${secret}`).toBe(`\${{ secrets.${secret} }}`);
      }
    }
  });

  it('gives neither secret to any other step, the smoke and the suites included', () => {
    for (const [where, step] of stepsOf(workflow).filter(([, s]) => !runsCommand(s))) {
      expect(JSON.stringify(step), `${where} sees a Cloudflare secret`).not.toMatch(/CLOUDFLARE_/);
    }
  });
});

// DEV sits behind Cloudflare Access, so its smoke and suites sign in with a service token (the v0.2.0 design); no
// other step sees it (shyden-labs/repo-template#312).
describe.each(['deploy-preview.yml', 'deploy-worker.yml'])("%s, DEV's Access service token", (name) => {
  const workflow = read(`.github/workflows/${name}`);
  const ACCESS = ['ACCESS_CLIENT_ID', 'ACCESS_CLIENT_SECRET'] as const;
  const visits = (step: Step): boolean => ['SMOKE_COMMAND', 'SUITES_COMMAND'].some((key) => key in (step.env ?? {}));

  it('reaches every step that visits the deployed site', () => {
    const visiting = stepsOf(workflow).filter(([, step]) => visits(step));
    expect(visiting.length).toBeGreaterThan(0);
    for (const [where, step] of visiting) {
      for (const secret of ACCESS) expect(step.env?.[secret], `${where} lacks ${secret}`).toBe(`\${{ secrets.${secret} }}`);
    }
  });

  it('reaches no other step', () => {
    for (const [where, step] of stepsOf(workflow).filter(([, s]) => !visits(s))) {
      expect(JSON.stringify(step), `${where} sees the Access token`).not.toMatch(/ACCESS_CLIENT_/);
    }
  });
});
