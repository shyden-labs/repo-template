import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * Steps of docs/adopting.md that a project's switch stalls without, pinned by the facts they must state.
 */
const guide = readFileSync('docs/adopting.md', 'utf8');

describe('docs/adopting.md', () => {
  // shyden-labs/repo-template#384: since 2026-12-02 GitHub does not start a `pull_request_target` workflow in
  // a public repository unless an Actions event policy allows it, so an old required check on that trigger
  // never posts and the last develop-to-main move cannot merge.
  it('says what to do when an old required check runs on pull_request_target', () => {
    expect(guide).toContain('GitHub blocks `pull_request_target` by default in public repositories');
    expect(guide).toContain('changelog/2026-12-02-github-actions-will-block-pull-request-target');
    expect(guide).toContain("removes that check from `main`'s required checks before the move");
  });

  // shyden-labs/repo-template#383: sonarcloud.yml does not wait on the quality gate, so only SonarCloud's own
  // check run enforces it on `main`, and only when repo-setup is given it as a required check.
  it('names SonarCloud Code Analysis among the checks repo-setup is given, saying why', () => {
    expect(guide).toContain('--check "SonarCloud Code Analysis=12526"');
    expect(guide).toContain('the only check that waits on the Sonar quality gate');
  });

  // shyden-labs/repo-template#361: projects call the template's workflows at a release instead of copying them,
  // and Dependabot keeps the release current.
  it('describes calling the template, not copying it', () => {
    expect(guide).not.toContain('nothing in the copy calls repo-template afterwards');
    expect(guide).toContain('uses: shyden-labs/repo-template/.github/workflows/checks.yml@');
    expect(guide).toContain('uses: shyden-labs/repo-template/.github/actions/template-root@');
  });

  // shyden-labs/repo-template#416: the guide's commands are the ones the self-test's stand-in extension runs.
  it.each(['deploy:release', 'test:smoke', 'rollback:release'])("gives the stand-in extension's own %s command", (name) => {
    const { scripts } = JSON.parse(readFileSync('tests/fixtures/ci/extension/package.json', 'utf8')) as { scripts: Record<string, string> };
    expect(guide.split('\n').find((line) => line.startsWith(`| \`${name}\``))).toContain(`\`${scripts[name] ?? 'no script'}\``);
  });

  it('says how to set an extension up: its kind, one signing key per item, and who may sign in to Google', () => {
    expect(guide).toContain('`--kind web` for a web app or a browser extension');
    expect(guide).toContain('a different signing key for each store item');
    expect(guide).toContain("assertion.sub in ['repo:<owner>/<repo>:environment:test', 'repo:<owner>/<repo>:environment:prod']");
  });

  // An entry file uses more than one template action (shyden-labs/repo-template#415), and `$/` in a project's copy
  // would name the project's own repository.
  it('points every template action an entry file uses at the release', () => {
    expect(guide).toContain(String.raw`s#uses: \$/.github/actions/\([a-z-]*\)#uses: shyden-labs/repo-template/.github/actions/\1@$tag#`);
  });

  it('pins each workflow call by its full commit SHA, as GitHub documents', () => {
    expect(guide).toContain('To pin a reusable workflow, reference it by its full commit SHA.');
    expect(guide).toContain('gh api repos/shyden-labs/repo-template/commits/');
  });

  it("lets Dependabot's github-actions ecosystem bump the template", () => {
    expect(guide).toContain('package-ecosystem: github-actions');
    expect(guide).toMatch(/Dependabot[^\n]*opens a pull request when the template releases/);
  });

  it('says a project copies no template script or called workflow', () => {
    expect(guide).toContain('No template script and no called workflow is copied');
  });

  // From the playwright-devices switch (2026-12-18).
  it('warns about the two things the first switch tripped on', () => {
    expect(guide).toContain('Conventional Commits');
    expect(guide).toContain('`dependabot-automerge / automerge` is skipped on every pull request that is not Dependabot');
  });

  // npm pack runs only the package's own lifecycle scripts (shyden-labs/repo-template#405).
  it("tells a library to build in prepack, citing npm's scripts docs", () => {
    expect(guide).toContain('`"prepack": "npm run build"`');
    expect(guide).toContain('docs.npmjs.com/cli/using-npm/scripts');
  });
});
