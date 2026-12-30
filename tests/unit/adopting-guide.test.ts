import { existsSync, readFileSync } from 'node:fs';
import { parse } from 'yaml';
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

  // shyden-labs/repo-template#417: Shyden chose Google's procedure (2026-12-29): one publisher holds the TEST
  // and PROD store items, so its one service account reaches both, and the guide records that limit.
  it('says one publisher holds both store items, and the rollback limit that follows', () => {
    expect(guide).toContain('Keep the TEST and PROD store items under one publisher');
    expect(guide).toContain('developer.chrome.com/docs/webstore/program-policies/spam-faq');
    expect(guide).toContain("name the variant in the TEST item's title");
    expect(guide).toContain('a TEST job could roll the PROD item back without approval');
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

// A web project copies these calls, so each must name a workflow the template has, give every input it requires and
// no other (shyden-labs/repo-template#312).
describe('the preview and DEV calls in the guide', () => {
  interface Call {
    uses?: string;
    with?: Record<string, unknown>;
    secrets?: Record<string, string>;
  }
  const section = guide.split("### A web project's previews and DEV\n")[1]?.split('\n### ')[0] ?? '';
  const calls = [...section.matchAll(/```yaml\n([\s\S]*?)```/g)].flatMap(([, block]) =>
    Object.values((parse(block ?? '') as { jobs?: Record<string, Call> }).jobs ?? {}).flatMap((job) => {
      const file = /^shyden-labs\/repo-template\/\.github\/workflows\/([a-z-]+\.yml)@/.exec(job.uses ?? '')?.[1];
      return file === undefined ? [] : [{ file, job }];
    }),
  );

  it('cover a preview, its removal on close and daily, DEV main and the front door', () => {
    expect(calls.map(({ file }) => file)).toEqual([
      'deploy-preview.yml',
      'sweep-previews.yml',
      'sweep-previews.yml',
      'deploy-worker.yml',
      'deploy-worker.yml',
    ]);
  });

  it('give each workflow the inputs it requires, and only inputs and secrets it has', () => {
    for (const { file, job } of calls) {
      const { inputs = {}, secrets = {} } = (
        parse(readFileSync(`.github/workflows/${file}`, 'utf8')) as {
          on: { workflow_call: { inputs?: Record<string, { required?: boolean }>; secrets?: Record<string, unknown> } };
        }
      ).on.workflow_call;
      const given = Object.keys(job.with ?? {});
      const required = Object.keys(inputs).filter((name) => inputs[name]?.required);
      expect(given, file).toEqual(expect.arrayContaining(required));
      expect(Object.keys(inputs), file).toEqual(expect.arrayContaining(given));
      expect(Object.keys(secrets), file).toEqual(expect.arrayContaining(Object.keys(job.secrets ?? {})));
    }
  });

  it("says Dependabot's runs read Dependabot's own secrets", () => {
    expect(section).toContain('the only secrets available to the workflow are Dependabot secrets');
  });
});

// shyden-labs/repo-template#420: the lint rules assume the strict compiler options, so the guide lists each one.
describe('what a project sets before its first checks', () => {
  const { compilerOptions } = JSON.parse(readFileSync('tsconfig.json', 'utf8')) as { compilerOptions: Record<string, unknown> };
  const STRICT = /^(?:strict|no[A-Z]\w+|exactOptionalPropertyTypes|skipLibCheck)$/;
  const options = Object.keys(compilerOptions).filter((name) => STRICT.test(name) && name !== 'noEmit');

  it.each(options)('the guide names the compiler option %s', (name) => {
    expect(guide).toContain(`\`${name}\``);
  });

  // shyden-labs/repo-template#519: a Worker whose tests run in Node keeps skipLibCheck off only if the generated
  // Workers types and Node's types never share a project; Yawelo Idle hit 94 duplicate-global errors without it.
  describe('a Worker tested in Node, with skipLibCheck off', () => {
    const section = guide.split("### A Worker's types with skipLibCheck off\n")[1]?.split('\n### ')[0]?.split('\n## ')[0] ?? '';
    const example = ['workers/front-door/front-door.ts', 'tests/unit/front-door.test.ts', 'workers/front-door/tsconfig.worker.json'];

    it('keeps the generated Workers types and Node types in separate projects', () => {
      expect(section).toContain('its own `Env` interface');
      expect(section).toContain('`types: []`');
      expect(section).toContain('`.cloudflare/types/index.d.ts`');
    });

    it.each(example)('names the front door file %s as the worked example, and the file exists', (path) => {
      expect(section).toContain(`\`${path}\``);
      expect(existsSync(path)).toBe(true);
    });

    it("sends code that needs Workers-only types to Cloudflare's Vitest plugin, citing its docs", () => {
      expect(section).toContain('`@cloudflare/vitest-plugin/types`');
      expect(section).toContain('developers.cloudflare.com/workers/testing/vitest-integration/write-your-first-test/');
    });

    it('says Cloudflare documents no way for a Node test to read a cf config, citing the page', () => {
      expect(section).toContain('documents no way to read the resolved config');
      expect(section).toContain('developers.cloudflare.com/cf/projects/cloudflare-config/');
    });

    // shyden-labs/repo-template#521: until Cloudflare fixes the package, the guide says why a skipLibCheck-off
    // Node project cannot import cf/config, so a project does not spend a day finding out (Yawelo Idle did).
    it("says why importing cf/config fails with skipLibCheck off, citing TypeScript's publishing guide", () => {
      expect(section).toContain('fails with `skipLibCheck` off');
      expect(section).toContain("`@cloudflare/config`'s declaration files use Workers globals");
      expect(section).toContain('lists only `zod`');
      expect(section).toContain('typescriptlang.org/docs/handbook/declaration-files/publishing.html');
      expect(section).toContain('shyden-labs/repo-template#521');
    });
  });

  // shyden-labs/repo-template#530: WebKit timed out on the Intel Mac pool even with one worker in 4 shards, so
  // Shyden chose WebKit on Linux, in the one `browsers` call, for every repository (2026-12-30).
  describe('WebKit runs on Linux', () => {
    const workflow = readFileSync('.github/workflows/browsers.yml', 'utf8');

    it('has no Mac section or Mac runner example', () => {
      expect(guide).not.toContain('### Real browsers on a Mac');
      expect(guide).not.toContain('#real-browsers-on-a-mac');
      expect(guide).not.toContain('runner: macos-26-intel');
      expect(guide).not.toContain('test:browsers:webkit');
    });

    it('says WebKit runs in the one Linux call, why, and what that gives up', () => {
      expect(guide).toContain('WebKit runs on Linux, in the same `browsers` call as the other browsers');
      expect(guide).toContain('playwright.dev/docs/ci');
      expect(guide).toContain('timed out on the Intel Mac runners even with one worker in 4 shards');
      expect(guide).toContain('not Safari as Apple ships it');
      expect(guide).toContain('shyden-labs/repo-template#530');
    });

    it('browsers.yml does not offer a Mac for WebKit', () => {
      expect(workflow).not.toContain('`macos-26-intel` for WebKit');
      expect(workflow).not.toContain("WebKit on\n#      Apple's own system is a second call");
      expect(workflow).toContain('WebKit runs on Linux with the other browsers (shyden-labs/repo-template#530)');
    });
  });

  it('the Workers recipe names the token permissions to check first', () => {
    const recipe = readFileSync('docs/pages-to-workers.md', 'utf8');
    expect(recipe).toContain('Workers Scripts Edit');
    expect(recipe).toContain('D1 Edit');
  });
});
