import { describe, it, expect } from 'vitest';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { parse } from 'yaml';

/**
 * Projects call the template's workflows from their own repositories (shyden-labs/repo-template#361), where the
 * checkout is the project's, not the template's. So a called workflow finds the template's scripts through
 * `.github/actions/template-root`, which sets TEMPLATE_ROOT to the template beside the action, at the called
 * commit (measured: run 50245141538 here, shyden-labs/shyden.co.uk run 50260286897 cross-repository).
 * Reading a file is not a process or a connection, so this stays a unit test.
 */
interface Step {
  id?: string;
  uses?: string;
  run?: string;
  env?: Record<string, string>;
}
interface Job {
  steps?: Step[];
}

const WORKFLOWS = '.github/workflows';
const ACTION = '.github/actions/template-root/action.yml';
const USES_ROOT = '$/.github/actions/template-root';
/** Each step that runs a template script reads the action's output into TEMPLATE_ROOT. */
const FROM_OUTPUT = '${{ steps.template.outputs.path }}';
const usesTemplateRoot = (s: Step): boolean => s.uses === USES_ROOT && s.id === 'template';
/** A step naming $TEMPLATE_ROOT whose env does not set it from the action's output. */
const unset = (job: Job): Step[] =>
  (job.steps ?? []).filter((s) => /\$\{?TEMPLATE_ROOT/.test(s.run ?? '') && s.env?.['TEMPLATE_ROOT'] !== FROM_OUTPUT);
/** The template's own proof, never called by a project. */
const TEMPLATE_ONLY = new Set(['self-test.yml']);

const text = (file: string): string => readFileSync(`${WORKFLOWS}/${file}`, 'utf8');
const workflows = readdirSync(WORKFLOWS).filter((f) => /\.ya?ml$/.test(f) && !TEMPLATE_ONLY.has(f));
const called = workflows.filter((f) => /^\s*workflow_call:/m.test(text(f)));
const jobsOf = (file: string): Record<string, Job> => (parse(text(file)) as { jobs?: Record<string, Job> }).jobs ?? {};

/** A `scripts/` path in a run line that is not read through TEMPLATE_ROOT. */
const fromCheckout = (run: string): string[] =>
  [...run.matchAll(/(\S*)scripts\/[\w./-]+/g)].map((m) => m[0]).filter((path) => !/^"?\$\{?TEMPLATE_ROOT\}?\/scripts\//.test(path));
const runsScript = (step: Step): boolean => /scripts\/[\w./-]+/.test(step.run ?? '');

describe('the template-root action', () => {
  it('exists', () => {
    expect(existsSync(ACTION)).toBe(true);
  });

  it('sets TEMPLATE_ROOT from the action path and checks the scripts are there', () => {
    const action = existsSync(ACTION) ? readFileSync(ACTION, 'utf8') : '';
    expect(action).toContain('GITHUB_ACTION_PATH');
    // An output, not $GITHUB_ENV: zizmor refuses environment-file writes (run 50276374078), and GitHub's
    // checker cannot see an env value set at run time in an expression.
    expect(action).toContain('GITHUB_OUTPUT');
    expect(action).not.toContain('GITHUB_ENV');
    expect(action).toMatch(/outputs:\s+path:/);
    expect(action).toContain('scripts/cli.ts');
  });
});

describe('workflow-lint brings its own checker', () => {
  // Its checker imports npm packages, which a calling project need not have: they are installed from the
  // template's own lockfile, in TEMPLATE_ROOT, and the checker reads the project's files from the checkout.
  const steps = (): (Step & { name?: string; 'working-directory'?: string })[] => jobsOf('workflow-lint.yml')['workflow-lint']?.steps ?? [];

  it('installs in TEMPLATE_ROOT', () => {
    const install = steps().find((s) => s.name === 'Install');
    expect(install?.['working-directory']).toBe(FROM_OUTPUT);
  });

  it('runs the checker built in TEMPLATE_ROOT, not the project npm script', () => {
    const lint = steps().find((s) => s.name === "GitHub's checker and shellcheck");
    expect(lint?.run).not.toContain('npm run workflow-lint');
    expect(lint?.run).toContain('"$TEMPLATE_ROOT/scripts/workflow-lint/dist/lint.mjs"');
  });
});

describe('called workflows run the template scripts from TEMPLATE_ROOT', () => {
  it('finds the called workflows', () => {
    expect(called).toEqual(expect.arrayContaining(['checks.yml', 'deploy-test.yml', 'promote-prod.yml', 'workflow-lint.yml']));
  });

  it.each(called)('%s names no script in the checkout', (file) => {
    const found = Object.entries(jobsOf(file)).flatMap(([name, job]) =>
      (job.steps ?? []).flatMap((s) => fromCheckout(s.run ?? '').map((p) => `${name}: ${p}`)),
    );
    expect(found).toEqual([]);
  });

  it.each([...called, 'release-web.yml', 'promote-web.yml'])('%s gives each script step TEMPLATE_ROOT from the action', (file) => {
    const missing = Object.entries(jobsOf(file)).flatMap(([name, job]) => unset(job).map((s) => `${name}: ${s.run?.split('\n')[0] ?? ''}`));
    expect(missing).toEqual([]);
  });

  it.each(called)('%s sets TEMPLATE_ROOT before each job runs a script', (file) => {
    const missing = Object.entries(jobsOf(file)).filter(([, job]) => {
      const steps = job.steps ?? [];
      const first = steps.findIndex(runsScript);
      return first !== -1 && !steps.slice(0, first).some(usesTemplateRoot);
    });
    expect(missing.map(([name]) => name)).toEqual([]);
  });
});

describe('the build is verified as repo-template built it', () => {
  // A project calling the template's build gets attestations signed by the called workflow, so the signer is
  // repo-template's build-release.yml wherever it runs (`gh attestation verify --help`: a reusable workflow's
  // attestation must be checked with --signer-workflow; shyden-labs/repo-template#361).
  it.each(['deploy-test.yml', 'promote-prod.yml'])('%s names repo-template build-release.yml as the signer', (file) => {
    const signers = [...text(file).matchAll(/--signer-workflow\s+"?([^"\s\\]+)"?/g)].map((m) => m[1]);
    expect(signers.length).toBeGreaterThan(0);
    expect(new Set(signers)).toEqual(new Set(['shyden-labs/repo-template/.github/workflows/build-release.yml']));
  });
});

describe('entry workflows run the template scripts from TEMPLATE_ROOT too', () => {
  // A project's copy of an entry file names the action as shyden-labs/repo-template/.github/actions/template-root
  // at a release, so its script steps reach the template's scripts the same way (shyden-labs/repo-template#361).
  // release-template.yml is the template's own release: no project copies it, and it runs in this checkout alone.
  const entries = workflows.filter((f) => !called.includes(f) && f !== 'release-template.yml');

  it('finds the entry workflows', () => {
    expect(entries).toEqual(expect.arrayContaining(['release-web.yml', 'promote-web.yml', 'pull-request.yml']));
  });

  it.each(entries)('%s names no script in the checkout', (file) => {
    const found = Object.entries(jobsOf(file)).flatMap(([name, job]) =>
      (job.steps ?? []).flatMap((s) => fromCheckout(s.run ?? '').map((p) => `${name}: ${p}`)),
    );
    expect(found).toEqual([]);
  });

  it.each(entries)('%s sets TEMPLATE_ROOT before each job runs a script', (file) => {
    const missing = Object.entries(jobsOf(file)).filter(([, job]) => {
      const steps = job.steps ?? [];
      const first = steps.findIndex(runsScript);
      return first !== -1 && !steps.slice(0, first).some(usesTemplateRoot);
    });
    expect(missing.map(([name]) => name)).toEqual([]);
  });
});
