import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { withoutPinnedShas, withoutYamlComments, withoutYamlQuotes, yamlBlock } from './source-text.ts';
import { jobsOf } from './workflow-honesty.ts';

/**
 * The production deploy (shyden-labs/repo-template#235; Shyden 2026-11-29, global CLAUDE.md
 * "One release process, every project"): started by hand with a tag, it first fails naming each
 * missing or red check on the tag's commit; only when every one is green does it reach the
 * `production` environment, whose only reviewer is ShydenMcM. After the deploy, main
 * fast-forwards to the tag with the project's App and the release is marked latest. Every pull
 * request, and a hand-started rehearsal, runs the same lines in `production-rehearsal`, which
 * holds nothing. Read from comment-stripped, quote-free text, so a comment cannot stand in for a
 * line.
 */

const read = () => withoutYamlQuotes(withoutYamlComments(withoutPinnedShas(readFileSync('.github/workflows/deploy-prod.yml', 'utf8'))));
const jobs = () => jobsOf(read());
/** Expected text, read the same way: no quotes. */
const lines = (...each: string[]) => withoutYamlQuotes(each.join('\n'));
const stepsOf = (job: string): string[] => job.split(/^(?= {6}- )/m).slice(1);
const stepNamed = (job: string, name: string) =>
  (stepsOf(jobs()[job] ?? '').find((step) => step.includes(`name: ${withoutYamlQuotes(name)}\n`)) ?? '').trimEnd();
const REHEARSAL = '${{ github.event_name == pull_request || inputs.rehearsal }}';

describe('deploy-prod.yml', () => {
  it('starts by hand with a tag, or as a rehearsal, and on every pull request as a rehearsal', () => {
    expect(yamlBlock(read(), 'on')).toBe(
      lines(
        'on:',
        '  workflow_dispatch:',
        '    inputs:',
        '      tag:',
        '        description: The release tag to put live, vX.Y.Z',
        '        required: true',
        '        type: string',
        '      rehearsal:',
        '        description: Run every line without deploying, moving main or publishing',
        '        type: boolean',
        '        default: false',
        '  pull_request:',
      ),
    );
  });

  it('grants nothing by default, and never cancels a deploy halfway', () => {
    expect(
      read()
        .split('\n')
        .filter((line) => line.startsWith('permissions:')),
    ).toEqual(['permissions: {}']);
    expect(yamlBlock(read(), 'concurrency')).toBe(
      lines(
        'concurrency:',
        "  group: ${{ github.event_name == 'pull_request' && format('deploy-prod-rehearsal-{0}', github.event.pull_request.number) || 'deploy-prod' }}",
        '  cancel-in-progress: false',
      ),
    );
  });

  it('has the gate, then the deploy', () => {
    expect(Object.keys(jobs())).toEqual(['gate', 'deploy-prod']);
  });

  it('gates with read rights alone, before any environment, naming each missing or red check', () => {
    const job = jobs().gate ?? '';
    expect(yamlBlock(job, 'permissions', '    ')).toBe(
      lines('    permissions:', '      contents: read', '      checks: read', '      statuses: read'),
    );
    expect(job).not.toContain('environment:');
    expect(stepNamed('gate', 'Refuse unless every check on the tag is green')).toBe(
      lines(
        '      - name: Refuse unless every check on the tag is green',
        '        id: gate',
        '        env:',
        '          GH_TOKEN: ${{ github.token }}',
        `          REHEARSAL: ${REHEARSAL}`,
        '          TAG: ${{ steps.tag.outputs.tag }}',
        '        run: node scripts/prod-gate.ts "$TAG"',
      ),
    );
  });

  // shyden-labs/repo-template#279 (found by ShyTalk's review): the deploy ships exactly the commit
  // the gate judged, never the workflow's own ref, and refuses a tag moved since.
  it('hands the judged commit from the gate to the deploy, which checks out exactly that commit', () => {
    expect(yamlBlock(jobs().gate ?? '', 'outputs', '    ')).toBe(lines('    outputs:', '      sha: ${{ steps.gate.outputs.sha }}'));
    expect(jobs()['deploy-prod']).toContain(
      lines('      - uses: actions/checkout@<sha>', '        with:', '          ref: ${{ needs.gate.outputs.sha }}'),
    );
  });

  it('refuses to deploy when the tag no longer names the judged commit', () => {
    expect(stepNamed('deploy-prod', 'Refuse a tag moved since the gate')).toBe(
      lines(
        '      - name: Refuse a tag moved since the gate',
        '        env:',
        '          JUDGED: ${{ needs.gate.outputs.sha }}',
        '          TAG: ${{ steps.tag.outputs.tag }}',
        '        run: |',
        '          now=$(git rev-parse "refs/tags/$TAG^{commit}")',
        '          if [ "$now" != "$JUDGED" ]; then',
        '            echo "::error title=The tag moved::$TAG now names ${now:0:7}, not ${JUDGED:0:7}, the commit the gate judged: nothing was deployed"',
        '            exit 1',
        '          fi',
      ),
    );
    const job = jobs()['deploy-prod'] ?? '';
    expect(job.indexOf('name: Refuse a tag moved since the gate')).toBeGreaterThan(job.indexOf('name: Name the release'));
    expect(job.indexOf('name: Refuse a tag moved since the gate')).toBeLessThan(job.indexOf('name: Deploy to production'));
  });

  it('names the release from the input; a pull request tags develop locally, as no tag exists', () => {
    for (const job of ['gate', 'deploy-prod']) {
      expect(stepNamed(job, 'Name the release')).toBe(
        lines(
          '      - name: Name the release',
          '        id: tag',
          '        env:',
          "          PULL_REQUEST: ${{ github.event_name == 'pull_request' }}",
          '          TAG: ${{ inputs.tag }}',
          '        run: |',
          '          if [ "$PULL_REQUEST" = true ]; then',
          '            git tag -f v0.0.1 origin/develop',
          '            TAG=v0.0.1',
          '          fi',
          '          echo "tag=$TAG" >> "$GITHUB_OUTPUT"',
        ),
      );
    }
  });

  it('deploys only after the gate, in production, or in production-rehearsal when rehearsing', () => {
    const job = jobs()['deploy-prod'] ?? '';
    expect(job).toContain('    needs: gate');
    expect(job).toContain(
      lines("    environment: ${{ (github.event_name == 'pull_request' || inputs.rehearsal) && 'production-rehearsal' || 'production' }}"),
    );
    expect(job).toContain(
      lines("    if: ${{ github.repository != 'shyden-labs/repo-template' || github.event_name == 'pull_request' || inputs.rehearsal }}"),
    );
    expect(yamlBlock(job, 'permissions', '    ')).toBe(lines('    permissions:', '      contents: read', '      issues: read'));
  });

  it("moves main with the project's App, whose key lives in production alone, never when rehearsing", () => {
    expect(stepNamed('deploy-prod', "Act as the project's App")).toBe(
      lines(
        "      - name: Act as the project's App",
        '        id: app',
        `        if: \${{ !(github.event_name == 'pull_request' || inputs.rehearsal) }}`,
        '        uses: actions/create-github-app-token@<sha>',
        '        with:',
        '          client-id: ${{ vars.APP_CLIENT_ID }}',
        '          private-key: ${{ secrets.APP_PRIVATE_KEY }}',
        '          permission-contents: write',
        '          permission-issues: write',
      ),
    );
    // Shyden 2026-12-06 (shyden-labs/repo-template#244): one approval per PROD deploy, done the safest way. The
    // checkout keeps no credential, and the App's token is made only after the smoke, so no downloaded code ever
    // runs while it exists.
    expect(jobs()['deploy-prod']).toContain(
      lines('          token: ${{ github.token }}', '          persist-credentials: false', '          fetch-depth: 0'),
    );
  });

  it('builds the change logs since the last live release before deploying', () => {
    const job = jobs()['deploy-prod'] ?? '';
    expect(stepNamed('deploy-prod', 'Build the change logs since the live release')).toBe(
      lines(
        '      - name: Build the change logs since the live release',
        '        env:',
        '          GH_TOKEN: ${{ github.token }}',
        '          TAG: ${{ steps.tag.outputs.tag }}',
        '        run: node scripts/changelog.ts live "$TAG" live-notes.md',
      ),
    );
    expect(job.indexOf('name: Build the change logs')).toBeLessThan(job.indexOf('name: Deploy to production'));
  });

  it('deploys nothing when rehearsing; a project fills the step in, and until then it fails by name', () => {
    const step = stepNamed('deploy-prod', 'Deploy to production');
    expect(step).toContain(lines('          REHEARSAL: ' + REHEARSAL));
    expect(step).toContain(lines('if [ "$REHEARSAL" = true ]; then'));
    expect(step).toContain(
      lines("::error title=deploy-prod is not filled in::Replace this step with the project's own production deploy of the tagged commit"),
    );
    expect(step.endsWith('exit 1')).toBe(true);
  });

  it('then moves main and marks the release latest, last', () => {
    const job = jobs()['deploy-prod'] ?? '';
    expect(stepNamed('deploy-prod', 'Move main and mark the release latest')).toBe(
      lines(
        '      - name: Move main and mark the release latest',
        '        env:',
        '          GH_TOKEN: ${{ steps.app.outputs.token || github.token }}',
        `          REHEARSAL: ${REHEARSAL}`,
        '          TAG: ${{ steps.tag.outputs.tag }}',
        '        run: |',
        '          git config --local http.https://github.com/.extraheader "AUTHORIZATION: basic $(printf x-access-token:%s "$GH_TOKEN" | base64 -w0)"',
        '          node scripts/promote.ts "$TAG" live-notes.md',
      ),
    );
    expect(stepsOf(job).at(-1)?.trimEnd()).toBe(stepNamed('deploy-prod', 'Move main and mark the release latest'));
  });
});

// shyden-labs/repo-template#244 AC2: the smoke after the PROD deploy runs inside the deploy job,
// after the deploy and before main moves, so a failed smoke fails the run and main stays where
// it was; a second job in production would ask for approval again.
describe('the smoke after the production deploy', () => {
  const REHEARSING = "(github.event_name == 'pull_request' || inputs.rehearsal)";

  it('runs between the deploy and moving main', () => {
    const names = stepsOf(jobs()['deploy-prod'] ?? '')
      .map((step) => /name: (.*)\n/.exec(step)?.[1])
      .filter((name) => name !== undefined);
    expect(names.slice(names.indexOf('Deploy to production'))).toEqual(
      lines(
        'Deploy to production',
        'Serve the rehearsal site',
        'Check production is healthy',
        "Act as the project's App",
        'Move main and mark the release latest',
      ).split('\n'),
    );
    expect(stepNamed('deploy-prod', 'Deploy to production')).toContain('        id: deploy\n');
  });

  it('checks the address the deploy wrote, or the rehearsal site when rehearsing', () => {
    expect(stepNamed('deploy-prod', 'Check production is healthy')).toBe(
      lines(
        '      - name: Check production is healthy',
        '        timeout-minutes: 15',
        '        env:',
        '          NODE_VERSION: ${{ steps.node.outputs.version }}',
        `          SMOKE_ADDRESS: \${{ ${REHEARSING} && 'http://127.0.0.1:8080' || steps.deploy.outputs.address }}`,
        `          SMOKE_CHECKS: \${{ ${REHEARSING} && 'tests/fixtures/smoke-site/smoke-checks.json' || 'smoke-checks.json' }}`,
        '        run: |',
        '          docker run --rm --network host --volume "$PWD:/source:ro" --env SMOKE_ADDRESS --env SMOKE_CHECKS "node:$NODE_VERSION" \\',
        "            sh -c 'cp -R /source /work && cd /work && node scripts/npm-ci.ts && node_modules/.bin/playwright install --with-deps --only-shell chromium && node scripts/smoke.ts'",
      ),
    );
    expect(stepNamed('deploy-prod', 'Serve the rehearsal site')).toContain(lines(`        if: \${{ ${REHEARSING} }}`));
  });

  // Shyden 2026-12-06: one approval, the safest way. The packages the smoke downloads run only in a throwaway
  // container that reads the checkout and cannot change it, so nothing they leave behind outlives the step.
  it('runs every downloaded package in a throwaway container, never on the runner', () => {
    const names = stepsOf(jobs()['deploy-prod'] ?? '').map((step) => /name: (.*)\n/.exec(step)?.[1]);
    expect(names).not.toContain('Install');
    expect(names).not.toContain('Install the browser');
  });
});

describe('release-checks.json', () => {
  it("names the template's own required checks; a project adds its end-to-end and device checks", () => {
    expect(JSON.parse(readFileSync('release-checks.json', 'utf8'))).toEqual({
      required: ['build-and-test', 'coverage', 'sonarcloud / sonarcloud', 'SonarCloud Code Analysis'],
    });
  });
});

describe('the docs', () => {
  const readme = readFileSync('README.md', 'utf8').replaceAll(/\s+/g, ' ');

  it('README lists deploy-prod.yml and release-checks.json, and says how a project sets production up', () => {
    expect(readme).toContain(
      "| `.github/workflows/deploy-prod.yml`, `scripts/prod-gate.ts`, `scripts/promote.ts`, `release-checks.json` | The production deploy, started by hand with a tag: it fails naming each missing or red check on the tag, waits for Shyden's approval in `production`, then fast-forwards `main` to the tag and marks its release latest; every pull request rehearses it. |",
    );
    expect(readme).toContain(
      "In the `production` environment, make ShydenMcM the only required reviewer, let only `main` deploy to it, and set the App's client id as the variable `APP_CLIENT_ID` and its private key as the secret `APP_PRIVATE_KEY`. List every check a release needs in `release-checks.json`, adding your end-to-end (`e2e-test`) and device (`devices`) checks.",
    );
  });
});

// shyden-labs/repo-template#244: the README says where the smoke runs after TEST and PROD deploys.
describe('the docs on the smoke', () => {
  const readme = readFileSync('README.md', 'utf8').replaceAll(/\s+/g, ' ');

  it('README says the TEST and PROD deploys run the smoke, and where', () => {
    expect(readme).toContain(
      '`deploy-test.yml` calls the same workflow as its job `smoke-test`, with no pass, and makes the pre-release only when it passes. `deploy-prod.yml` runs the same checks as steps of its deploy job, after the deploy and before `main` moves, so a failed smoke leaves `main` where it was and asks for no second approval. Its packages run in a throwaway container that cannot change the checkout, and the App token that moves `main` is made only after the smoke passes.',
    );
    expect(readme).not.toContain('TEST and production deploys will call the same workflow');
  });
});
