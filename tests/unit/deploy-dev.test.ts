import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { withoutYamlComments, withoutYamlQuotes, yamlBlock as topLevel } from './source-text.ts';

/**
 * A merge into `develop` deploys to dev by a workflow trigger (shyden-labs/repo-template#12; operator
 * 2026-10-14). Read from comment-stripped, quote-free text, so a comment
 * describing the trigger cannot stand in for it, and compared exactly, so a
 * widened trigger fails as surely as a missing one.
 */

const WORKFLOW = '.github/workflows/deploy-dev.yml';
const workflow = () => withoutYamlQuotes(withoutYamlComments(readFileSync(WORKFLOW, 'utf8')));

describe('deploy-dev', () => {
  it('runs on every push to develop, on every pull request as a rehearsal, and otherwise only by hand', () => {
    expect(topLevel(workflow(), 'on')).toBe(
      ['on:', '  push:', '    branches: [develop]', '  pull_request:', '  workflow_dispatch:'].join('\n'),
    );
  });

  // A newer pending run in a group cancels the older pending one, and a
  // cancelled step reads as unrun (shyden-labs/repo-template#35), so a rehearsal never shares develop's group.
  it('queues a deploy behind the running one, and rehearses each pull request in its own group', () => {
    expect(topLevel(workflow(), 'concurrency')).toBe(
      [
        'concurrency:',
        '  group: ${{ github.event_name == pull_request && format(deploy-dev-rehearsal-{0}, github.event.pull_request.number) || deploy-dev }}',
        '  cancel-in-progress: false',
      ].join('\n'),
    );
  });

  // Every branch may deploy to dev (shyden-labs/repo-template#185; global rule, Shyden 2026-11-13), so a
  // branch started by hand deploys. A pull request still rehearses with no credential by default.
  it('deploys from the dev environment, and rehearses in dev-rehearsal, which holds no credential', () => {
    const jobs = topLevel(workflow(), 'jobs').split('\n');
    expect(jobs).toContain('    environment: ${{ github.event_name == pull_request && dev-rehearsal || dev }}');
    expect(jobs.filter((line) => /^ {4}environment:/.test(line))).toHaveLength(1);
  });

  // On a pull request's later pushes (`synchronize`) `before` is the previous
  // push, so a rehearsal diffs against the base whatever `before` holds
  // (shyden-labs/repo-template#204, found in shyden-labs/shydesk#210).
  it('lists what a pull request changes against its base, not its previous push', () => {
    expect(topLevel(workflow(), 'jobs').split('\n')).toContain(
      '          BEFORE: ${{ github.event_name == pull_request && github.event.pull_request.base.sha || github.event.before }}',
    );
  });

  // The template hosts nothing, so its own develop skips the deploy (shyden-labs/repo-template#43,
  // Shyden 2026-10-27), and a repository made from it, under any other name,
  // runs it. The template's pull requests still rehearse (shyden-labs/repo-template#121, Shyden
  // 2026-10-28), so the rehearsal is proved before a project copies it. One
  // job only: the pull request rehearsal is this same job (shyden-labs/repo-template#35 AC3), so the
  // condition covers it and its steps cannot drift from the deploy.
  // smoke-dev follows it (shyden-labs/repo-template#243), so it is skipped whenever the deploy is.
  it('has the deploy-dev job, skipped in the template itself except to rehearse a pull request, then the smoke', () => {
    const jobs = topLevel(workflow(), 'jobs').split('\n');
    expect(jobs.filter((line) => /^ {2}\S/.test(line))).toEqual(['  deploy-dev:', '  smoke-dev:']);
    expect(jobs.filter((line) => /^ {4}if:/.test(line))).toEqual([
      '    if: ${{ github.repository != shyden-labs/repo-template || github.event_name == pull_request }}',
    ]);
  });

  // No other job key may skip it or pass it on failure (`continue-on-error`). Its permissions are
  // granted at job level (SonarCloud githubactions:S8264, PR shyden-labs/repo-template#194).
  it('gives the deploy job no key but its permissions, condition, runner, environment, address output and steps', () => {
    const keys = topLevel(topLevel(workflow(), 'jobs'), 'deploy-dev', '  ')
      .split('\n')
      .filter((line) => /^ {4}\S/.test(line))
      .map((line) => line.trim().split(':')[0]);
    expect(keys).toEqual(['permissions', 'if', 'runs-on', 'environment', 'outputs', 'steps']);
  });

  // Only the template's rehearsal passes the placeholder: the template has
  // nothing to deploy (shyden-labs/repo-template#121). Anywhere else, or on a real deploy, it fails
  // until the project fills it in.
  it('still fails in a repository made from the template until it fills in its deploy', () => {
    const jobs = topLevel(workflow(), 'jobs').split('\n');
    const step = jobs.indexOf('      - name: Deploy the changed areas to dev');
    expect(jobs.slice(step, step + 11)).toEqual([
      '      - name: Deploy the changed areas to dev',
      '        id: deploy',
      '        env:',
      '          DEPLOY_REHEARSAL: ${{ github.event_name == pull_request }}',
      '        run: |',
      '          if [ $GITHUB_REPOSITORY = shyden-labs/repo-template ] && [ $DEPLOY_REHEARSAL = true ]; then',
      '            echo The template hosts nothing, so its rehearsal deploys nothing.',
      '            exit 0',
      '          fi',
      '          echo ::error title=deploy-dev is not filled in::Replace this step with the projects own dev deploy, acting only on the areas in changed-files.txt, and deploying nothing when DEPLOY_REHEARSAL is true, and writing address=<the https address it deployed> to \\$GITHUB_OUTPUT (README, Using it, step 7).',
      '          exit 1',
    ]);
  });

  // shyden-labs/repo-template#185: no ref guard stops a hand-started run from any branch deploying.
  it('deploys from whichever branch it was started on, with no check of the ref', () => {
    expect(workflow()).not.toMatch(/github\.ref\b|github\.head_ref|GITHUB_REF\b/);
  });
});

// shyden-labs/repo-template#185: `dev` lets every branch deploy, and fork pull requests get no secrets
// because only pull_request_target runs with them, so no workflow on it may name an environment.
// (release-cut runs on it, naming none and running none of the pull request's code.)
describe('every workflow', () => {
  const dir = '.github/workflows';
  it.each(readdirSync(dir).filter((f) => /\.ya?ml$/.test(f)))('%s names no environment if it runs on pull_request_target', (file) => {
    const text = withoutYamlComments(readFileSync(`${dir}/${file}`, 'utf8'));
    expect(text.includes('pull_request_target') && /^\s+environment:/m.test(text)).toBe(false);
  });
});
