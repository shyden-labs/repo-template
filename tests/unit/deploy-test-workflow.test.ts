import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { withoutPinnedShas, withoutYamlComments, withoutYamlQuotes, yamlBlock } from './source-text.ts';
import { jobsOf } from './workflow-honesty.ts';

/**
 * A release tag deploys TEST (shyden-labs/repo-template#234; Shyden 2026-11-29, global CLAUDE.md
 * "One release process, every project"): pushing a `vX.Y.Z` tag on a `develop` commit deploys
 * TEST with no approval and makes a GitHub pre-release holding both change logs. Every pull
 * request rehearses the deploy job, as deploy-dev.yml does. Read from comment-stripped,
 * quote-free text, so a comment cannot stand in for a line.
 */

const read = () => withoutYamlQuotes(withoutYamlComments(withoutPinnedShas(readFileSync('.github/workflows/deploy-test.yml', 'utf8'))));
const jobs = () => jobsOf(read());
/** Expected text, read the same way: no quotes. */
const lines = (...each: string[]) => withoutYamlQuotes(each.join('\n'));
/** A job's steps, each as its own text. */
const stepsOf = (job: string): string[] => job.split(/^(?= {6}- )/m).slice(1);
const stepNamed = (job: string, name: string) =>
  (stepsOf(jobs()[job] ?? '').find((step) => step.includes(`name: ${name}\n`)) ?? '').trimEnd();

describe('deploy-test.yml', () => {
  it('runs on a pushed release tag, and on every pull request as a rehearsal', () => {
    expect(yamlBlock(read(), 'on')).toBe(['on:', '  push:', '    tags: [v*.*.*]', '  pull_request:'].join('\n'));
  });

  it('grants nothing by default, and never cancels a deploy halfway', () => {
    expect(
      read()
        .split('\n')
        .filter((line) => line.startsWith('permissions:')),
    ).toEqual(['permissions: {}']);
    expect(yamlBlock(read(), 'concurrency')).toBe(
      [
        'concurrency:',
        '  group: ${{ github.event_name == pull_request && format(deploy-test-rehearsal-{0}, github.event.pull_request.number) || deploy-test }}',
        '  cancel-in-progress: false',
      ].join('\n'),
    );
  });

  it('has the deploy job, then the smoke, then the pre-release job, in that order', () => {
    expect(Object.keys(jobs())).toEqual(['deploy-test', 'smoke-test', 'pre-release']);
  });

  it('deploys through the test environment with only read rights; a pull request rehearses in test-rehearsal', () => {
    const job = jobs()['deploy-test'] ?? '';
    expect(job).toContain(['    permissions:', '      contents: read', '      issues: read'].join('\n'));
    expect(job).toContain('    if: ${{ github.repository != shyden-labs/repo-template || github.event_name == pull_request }}');
    expect(job).toContain('    environment: ${{ github.event_name == pull_request && test-rehearsal || test }}');
    expect(job).toContain('        with:\n          fetch-depth: 0');
  });

  it('rehearses on two local tags over develop, so the real lines run on a pull request', () => {
    expect(stepNamed('deploy-test', 'Name the release')).toBe(
      lines(
        '      - name: Name the release',
        '        id: tag',
        '        env:',
        '          REHEARSAL: ${{ github.event_name == pull_request }}',
        '          TAG: ${{ github.ref_name }}',
        '        run: |',
        '          if [ $REHEARSAL = true ]; then',
        '            git tag -f v0.0.0 origin/develop~5',
        '            git tag -f v0.0.1 origin/develop',
        '            TAG=v0.0.1',
        '          fi',
        '          echo "tag=$TAG" >> "$GITHUB_OUTPUT"',
      ),
    );
  });

  // shyden-labs/repo-template#279: a Dependabot security release tags a main commit (process step 10).
  it('refuses a tag on a commit neither develop nor main holds, naming it', () => {
    expect(stepNamed('deploy-test', 'Refuse a tag on neither develop nor main')).toBe(
      lines(
        '      - name: Refuse a tag on neither develop nor main',
        '        env:',
        '          TAG: ${{ steps.tag.outputs.tag }}',
        '        run: |',
        '          if ! git merge-base --is-ancestor "$TAG^{commit}" origin/develop && ! git merge-base --is-ancestor "$TAG^{commit}" origin/main; then',
        '            echo "::error title=Tag on neither develop nor main::$TAG is on a commit neither develop nor main holds: a release tags a develop commit, or a main one for a security release"',
        '            exit 1',
        '          fi',
      ),
    );
  });

  it('builds both change logs before deploying, which also refuses a tag that is not vX.Y.Z', () => {
    const job = jobs()['deploy-test'] ?? '';
    expect(stepNamed('deploy-test', 'Build the change logs')).toBe(
      lines(
        '      - name: Build the change logs',
        '        env:',
        '          GH_TOKEN: ${{ github.token }}',
        '          TAG: ${{ steps.tag.outputs.tag }}',
        '        run: node scripts/changelog.ts pre "$TAG" release-notes.md',
      ),
    );
    expect(job.indexOf('name: Build the change logs')).toBeLessThan(job.indexOf('name: Deploy to test'));
  });

  it('deploys nothing in the template; a project fills the step in, and until then it fails by name', () => {
    const step = stepNamed('deploy-test', 'Deploy to test');
    expect(step).toContain(lines('if [ "$GITHUB_REPOSITORY" = shyden-labs/repo-template ] && [ "$DEPLOY_REHEARSAL" = true ]; then'));
    expect(step).toContain(lines("::error title=deploy-test is not filled in::Replace this step with the project's own TEST deploy"));
    expect(step.trimEnd().endsWith('exit 1')).toBe(true);
  });

  it('hands the notes to the pre-release job', () => {
    expect(stepNamed('deploy-test', 'Keep the change logs')).toBe(
      lines(
        '      - name: Keep the change logs',
        '        uses: actions/upload-artifact@<sha>',
        '        with:',
        '          name: release-notes',
        '          path: release-notes.md',
        '          if-no-files-found: error',
      ),
    );
  });

  // A skipped job is not a green check (shyden-labs/repo-template#120), so the job always runs:
  // a pull request rehearses it, printing what it would publish.
  it('makes the pre-release after the deploy, with write rights to contents alone, publishing only for a pushed tag', () => {
    const job = jobs()['pre-release'] ?? '';
    expect(job).toContain('    needs: [deploy-test, smoke-test]');
    expect(job).not.toContain('    if:');
    expect(job).toContain(['    permissions:', '      contents: write'].join('\n'));
    expect(job).not.toContain('issues:');
    expect(jobs()['deploy-test']).toContain(['    outputs:', '      tag: ${{ steps.tag.outputs.tag }}'].join('\n'));
    expect(stepNamed('pre-release', 'Make the pre-release')).toBe(
      lines(
        '      - name: Make the pre-release',
        '        env:',
        '          GH_TOKEN: ${{ github.token }}',
        '          GH_REPO: ${{ github.repository }}',
        "          REHEARSAL: ${{ github.event_name == 'pull_request' }}",
        '          TAG: ${{ needs.deploy-test.outputs.tag }}',
        '        run: |',
        '          if [ "$REHEARSAL" = true ]; then',
        '            echo "Rehearsal, so not run: gh release create $TAG --verify-tag --prerelease --title $TAG --notes-file release-notes.md"',
        '            exit 0',
        '          fi',
        '          gh release create "$TAG" --verify-tag --prerelease --title "$TAG" --notes-file release-notes.md',
      ),
    );
  });
});

// shyden-labs/repo-template#244 AC1: the smoke after the TEST deploy. TEST has no gate, so no
// pass is sent; a failed smoke fails the run and the tag's status, and no pre-release is made.
describe('the smoke after the TEST deploy', () => {
  it("runs the smoke workflow against the address the deploy wrote, in the deploy's environment", () => {
    expect((jobs()['smoke-test'] ?? '').trimEnd()).toBe(
      lines(
        '  smoke-test:',
        '    needs: deploy-test',
        '    permissions:',
        '      contents: read',
        '    uses: ./.github/workflows/smoke.yml',
        '    with:',
        "      environment: ${{ github.event_name == 'pull_request' && 'test-rehearsal' || 'test' }}",
        '      address: ${{ needs.deploy-test.outputs.address }}',
        "      rehearsal: ${{ github.event_name == 'pull_request' }}",
      ),
    );
  });

  it('takes the address from the deploy step', () => {
    expect(jobs()['deploy-test']).toContain(
      ['    outputs:', '      tag: ${{ steps.tag.outputs.tag }}', '      address: ${{ steps.deploy.outputs.address }}'].join('\n'),
    );
    expect(stepNamed('deploy-test', 'Deploy to test')).toContain('        id: deploy\n');
  });
});

describe('the docs', () => {
  const readme = readFileSync('README.md', 'utf8').replaceAll(/\s+/g, ' ');

  it('README lists deploy-test.yml and says what a project fills in, or deletes when it hosts nothing', () => {
    expect(readme).toContain(
      '| `.github/workflows/deploy-test.yml` | The TEST deploy stub: a `vX.Y.Z` tag on a `develop` commit deploys to TEST and publishes a pre-release with both change logs; every pull request rehearses it. |',
    );
    expect(readme).toContain(
      "Fill in `deploy-test.yml`'s `Deploy to test` step with your own TEST deploy of the tagged commit, deployed as production deploys it, to TEST's own database.",
    );
    expect(readme).toContain('A repo that hosts nothing deletes `deploy-dev.yml`, `deploy-test.yml`,');
  });
});
