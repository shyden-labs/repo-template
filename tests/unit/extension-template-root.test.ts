import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { parse } from 'yaml';

/**
 * A browser extension's deploy, smoke and rollback commands run the template's chrome-web-store.ts
 * (docs/adopting.md, the script contract), and a project copies no template script, so each step that runs one
 * says where the template is (shyden-labs/repo-template#411). The self-test runs in the template's own checkout,
 * where a path to scripts/ works by luck, so its commands use TEMPLATE_ROOT too.
 */
interface Workflow {
  jobs: Record<string, { uses?: string; with?: Record<string, unknown>; steps?: Step[] }>;
}
interface Step {
  name?: string;
  env?: Record<string, string>;
  run?: string;
}

const load = (file: string) => parse(readFileSync(`.github/workflows/${file}`, 'utf8')) as Workflow;

const commandSteps = ['deploy-test-extension.yml', 'promote-extension-prod.yml'].flatMap((file) =>
  Object.entries(load(file).jobs).flatMap(([job, { steps = [] }]) =>
    steps
      .filter((step) => /\bbash -c "\$\w+_COMMAND"/.test(step.run ?? ''))
      .map((step) => ({ where: `${file} ${job} / ${step.name ?? ''}`, step })),
  ),
);

describe("a browser extension's commands reach the template's scripts", () => {
  it('finds the deploy, smoke and rollback steps', () => {
    expect(commandSteps.map(({ where }) => where)).toEqual([
      'deploy-test-extension.yml deploy / Deploy',
      'deploy-test-extension.yml deploy / Smoke',
      'promote-extension-prod.yml deploy / Deploy',
      'promote-extension-prod.yml deploy / Smoke',
      "promote-extension-prod.yml rollback / Roll back with the project's command",
      'promote-extension-prod.yml rollback / Smoke',
    ]);
  });

  it.each(commandSteps)('$where sets TEMPLATE_ROOT', ({ step }) => {
    expect(step.env?.TEMPLATE_ROOT).toBe('${{ steps.template.outputs.path }}');
  });

  it('the self-test calls the store script as a project does', () => {
    const text = readFileSync('.github/workflows/self-test.yml', 'utf8');
    expect(text).toContain('node "$TEMPLATE_ROOT/scripts/chrome-web-store.ts" upload');
    expect(text).not.toContain('$GITHUB_WORKSPACE/scripts/chrome-web-store.ts');
  });

  it('the script contract gives the commands in that form', () => {
    const guide = readFileSync('docs/adopting.md', 'utf8');
    for (const command of ['upload', 'status', 'rollback']) {
      expect(guide).toContain(`node "$TEMPLATE_ROOT/scripts/chrome-web-store.ts" ${command}`);
    }
    expect(guide).not.toContain('node scripts/chrome-web-store.ts');
  });
});
