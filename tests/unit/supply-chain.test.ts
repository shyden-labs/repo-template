import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { withoutYamlComments, withoutYamlQuotes } from './source-text.ts';
import { leaks, parseGroups } from './dependabot-groups.ts';

/**
 * The supply chain outside the workflows: Dependabot keeps every ecosystem current, Node is one exact
 * pin, and no install script runs unapproved. The workflow files themselves are checked by the workflow
 * checks (shyden-labs/repo-template#292, Task 4); the tests here read no workflow except to find a stray
 * npx or an old Node path.
 *
 * SOURCE TEXT, not YAML parsing: no YAML parser is available here and none is
 * worth adding ("no new npm dependencies").
 *
 * Each check is a function over text, run on this repo's files and on planted
 * text that breaks it, so every check is seen to fail as well as pass.
 */

const WORKFLOWS = '.github/workflows';
const DEPENDABOT = '.github/dependabot.yml';

/**
 * The config with its YAML comments removed. ASSERT ON THIS, never on the
 * raw text.
 *
 * These checks read source text, and this file DOCUMENTS the very patterns it
 * is checked for. Matched against the raw text, that prose SATISFIES a guard
 * on its own: shyden.co.uk's note spelled out `patterns: ["actions/cache*"]`
 * and passed its sub-path guard with no group configured (issue shyden-labs/repo-template#23).
 */
const configBody = () => withoutYamlComments(readFileSync(DEPENDABOT, 'utf8'));

/** How many times `pattern` occurs in `text`. */
const count = (text: string, pattern: RegExp) => text.split(pattern).length - 1;

describe('Dependabot keeps the pins from rotting', () => {
  /**
   * Declaring the group is not enough: it has to be the ONLY group that can
   * hold the package. Dependabot scores every group that matches, and a group
   * with no patterns outscores any wildcard, so a catch-all must exclude each
   * pattern group's patterns (Shyden 2026-10-20; issue shyden-labs/repo-template#39). Order decides
   * nothing. The model and its planted cases are in dependabot-groups.test.ts.
   */
  it("each pattern group's packages can land in that group alone, judged over every group read", () => {
    const ecosystems = parseGroups(withoutYamlQuotes(configBody()));
    expect({
      judged: ecosystems.map(({ ecosystem, groups }) => [ecosystem, groups.map(({ name }) => name)]),
      leaks: ecosystems.flatMap(leaks),
    }).toEqual({
      judged: [
        ['npm', ['vitest', 'playwright', 'patch-updates']],
        ['github-actions', ['actions-subpaths', 'repo-template', 'patch-updates']],
        ['docker', []],
      ],
      leaks: [],
    });
  });

  it('a Dependabot config exists', () => {
    expect(existsSync(DEPENDABOT)).toBe(true);
  });

  it('watches npm AND the GitHub Actions themselves', () => {
    const config = configBody();

    expect(config, 'npm dependencies unwatched').toMatch(/package-ecosystem:\s*["']?npm["']?/);
    expect(config, 'the actions that run CI are unwatched').toMatch(/package-ecosystem:\s*["']?github-actions["']?/);
  });

  // One `main` (design, Branching): with no target-branch, every pull request goes to the default branch.
  it('names no target-branch, so every PR goes to the default branch', () => {
    const config = configBody();

    expect(count(config, /package-ecosystem:/), 'no ecosystems declared').toBeGreaterThan(0);
    expect(config).not.toMatch(/target-branch:/);
  });

  // zizmor's dependabot-cooldown audit; security updates are not delayed by it (Dependabot's options reference).
  it('has every updater wait 7 days before proposing a new version', () => {
    const config = configBody();

    expect(count(config, /\n {4}cooldown:\n {6}default-days: 7(?=\n|$)/)).toBe(count(config, /package-ecosystem:/));
  });

  // Dependabot's npm run fails trying a TypeScript that typescript-eslint refuses. The bound is read from the
  // lockfile, so a typescript-eslint that accepts more turns this red (shyden-labs/repo-template#127).
  it('has the npm updater ignore the TypeScript versions the installed typescript-eslint refuses', () => {
    const { packages } = JSON.parse(readFileSync('package-lock.json', 'utf8')) as {
      packages: Record<string, { peerDependencies?: Record<string, string> }>;
    };
    const accepted = packages['node_modules/typescript-eslint']?.peerDependencies?.typescript;
    const [, refusedFrom = 'no upper bound'] = accepted?.split('<') ?? [];
    const npmEntry = configBody().split('- package-ecosystem:')[1];

    expect(npmEntry).toContain(
      ['    ignore:', "      - dependency-name: 'typescript'", `        versions: ['>=${refusedFrom}']`].join('\n'),
    );
  });

  // GitHub's Dependabot docs say an entry reads the manifests in its listed directories and are silent on npm
  // workspaces, so each workspace is listed by name (shyden-labs/repo-template#359).
  const workspaces = (JSON.parse(readFileSync('package.json', 'utf8')) as { workspaces?: string[] }).workspaces ?? [];
  it.each(workspaces)('has the npm updater read the workspace %s', (workspace) => {
    const directories = configBody().split('- package-ecosystem:')[1]?.split('\n')[1] ?? '';
    expect(directories).toContain(`'/${workspace}'`);
  });

  // `/` alone reads only .github/workflows and a root action.yml, so the SHA pins in .github/actions would rot.
  it('has the github-actions updater read the workflows and every local action', () => {
    expect(configBody()).toContain(["  - package-ecosystem: 'github-actions'", "    directories: ['/', '/.github/actions/*']"].join('\n'));
  });
});

const workflowFiles = () => readdirSync(WORKFLOWS).filter((f) => /\.ya?ml$/.test(f));
/** The exact Node the Dockerfile pins, or what is wrong with it: one line, `FROM node:26.<minor>.<patch>`, at or above 26.3.0. */
const nodePin = (text: string): { version: string } | { wrong: string } => {
  const lines = text.split('\n');
  if (lines.at(-1) === '') lines.pop();
  // shyden-labs/repo-template#188 (Sonar docker:S6471): the image never runs as root.
  if (lines.length !== 2) return { wrong: `holds ${lines.length} lines, not two` };
  const [line, user] = lines as [string, string];
  if (user !== 'USER node') return { wrong: `${user} is not USER node` };
  const pin = /^FROM node:26\.(\d+)\.(\d+)$/.exec(line);
  if (pin === null) return { wrong: `${line} is not FROM node:26.<minor>.<patch>` };
  if (Number(pin[1]) < 3) return { wrong: `${line} is below 26.3.0` };
  return { version: `26.${pin[1] as string}.${pin[2] as string}` };
};

describe('the template runs one Node and one runner, pinned exactly', () => {
  // No version is written here: a second copy would turn every Dependabot pull request red until edited by hand (reference-supply-chain.md, 2026-10-30).
  it('reads an exact Node 26 from the one file Dependabot bumps, whatever patch Dependabot moved it to', () => {
    const pin = nodePin(readFileSync('docker/node/Dockerfile', 'utf8'));
    // A refused file prints `wrong: <its reason>` here, with no branch left unrun on a valid file.
    expect(
      Object.entries(pin)
        .map(([key, value]) => `${key}: ${value}`)
        .join('\n'),
    ).toMatch(/^version: 26\.\d+\.\d+$/);
  });

  it.each([
    ['a bare major', 'FROM node:26\nUSER node\n', 'FROM node:26 is not FROM node:26.<minor>.<patch>'],
    ['a major and minor', 'FROM node:26.12\nUSER node\n', 'FROM node:26.12 is not FROM node:26.<minor>.<patch>'],
    ['lts', 'FROM node:lts\nUSER node\n', 'FROM node:lts is not FROM node:26.<minor>.<patch>'],
    ['latest', 'FROM node:latest\nUSER node\n', 'FROM node:latest is not FROM node:26.<minor>.<patch>'],
    ['a digest', 'FROM node@sha256:abc\nUSER node\n', 'FROM node@sha256:abc is not FROM node:26.<minor>.<patch>'],
    ['another image', 'FROM nodejs:26.12.1\nUSER node\n', 'FROM nodejs:26.12.1 is not FROM node:26.<minor>.<patch>'],
    ['a suffixed tag', 'FROM node:26.12.1-alpine\nUSER node\n', 'FROM node:26.12.1-alpine is not FROM node:26.<minor>.<patch>'],
    ['another major', 'FROM node:27.0.0\nUSER node\n', 'FROM node:27.0.0 is not FROM node:26.<minor>.<patch>'],
    ['a version below 26.3.0', 'FROM node:26.2.9\nUSER node\n', 'FROM node:26.2.9 is below 26.3.0'],
    ['two FROM lines', 'FROM node:26.12.1\nFROM node:26.13.0\nUSER node\n', 'holds 3 lines, not two'],
    ['no USER line', 'FROM node:26.12.1\n', 'holds 1 lines, not two'],
    ['a root user', 'FROM node:26.12.1\nUSER root\n', 'USER root is not USER node'],
    ['nothing', '', 'holds 0 lines, not two'],
  ])('refuses a Dockerfile holding %s', (_, text, wrong) => {
    expect(nodePin(text)).toEqual({ wrong });
  });

  it('accepts a pin with no final newline', () => {
    expect(nodePin('FROM node:26.3.0\nUSER node')).toEqual({ version: '26.3.0' });
  });

  // GitHub refuses Dependabot's Docker pull requests under .github/ (shyden-labs/repo-template#181, proven by shyden-labs/shyden.co.uk#1117).
  it('keeps the pin out of .github/, with nothing left naming the old path', () => {
    const readers = ['README.md', '.github/dependabot.yml', ...workflowFiles().map((file) => join(WORKFLOWS, file))];
    expect([existsSync('.github/node'), readers.filter((file) => readFileSync(file, 'utf8').includes('.github/node'))]).toEqual([
      false,
      [],
    ]);
  });

  it('has Dependabot bump the Dockerfile within major 26', () => {
    expect(configBody()).toContain(
      [
        "  - package-ecosystem: 'docker'",
        "    directory: '/docker/node'",
        '    schedule:',
        "      interval: 'weekly'",
        '    commit-message:',
        "      prefix: 'chore'",
        "      include: 'scope'",
        '    ignore:',
        "      - dependency-name: 'node'",
        '        update-types:',
        "          - 'version-update:semver-major'",
      ].join('\n'),
    );
  });

  interface Manifest {
    engines?: unknown;
    devDependencies?: Record<string, string>;
    allowScripts?: Record<string, boolean>;
  }
  const manifest = (): Manifest => JSON.parse(readFileSync('package.json', 'utf8')) as Manifest;
  const lockRoot = (): Manifest | undefined =>
    (JSON.parse(readFileSync('package-lock.json', 'utf8')) as { packages?: Record<string, Manifest> }).packages?.[''];

  // The lockfile keeps its own copy, and npm ci never checks the two agree.
  it('engines.node allows exactly 24.16+ within 24, or 26.3 and later, in package.json and its lockfile', () => {
    expect([manifest().engines, lockRoot()?.engines]).toEqual([{ node: '^24.16.0 || >=26.3.0' }, { node: '^24.16.0 || >=26.3.0' }]);
  });

  it('@types/node is pinned exactly within major 26', () => {
    expect(manifest().devDependencies?.['@types/node']).toMatch(/^26\.\d+\.\d+$/);
  });

  // npm 11 skips every dependency install script that allowScripts does not name, and warns about it. The only
  // install script fsevents has is the `node-gyp rebuild` npm adds for a package published with a binding.gyp,
  // but its tarball ships no binding.gyp, only a prebuilt universal fsevents.node that loads without it (shyden-labs/repo-template#70).
  // esbuild's postinstall only checks, and speeds up, the binary its optional platform package already ships;
  // the bundler runs without it (measured: `npx esbuild --version` printed 0.28.2 with the script skipped).
  // workerd's (cf's runtime, shyden-labs/repo-template#359) likewise only checks the binary its platform package
  // ships (measured: `workerd --version` printed 2026-12-10, and `cf deploy --dry-run` built, with it skipped).
  it('allowScripts denies esbuild, fsevents and workerd and approves nothing', () => {
    expect(manifest().allowScripts).toEqual({ esbuild: false, fsevents: false, workerd: false });
  });

  // An allow-scripts line in .npmrc approves packages past allowScripts, so the file is pinned whole.
  it('.npmrc holds engine-strict alone, so nothing approves an install script past allowScripts', () => {
    expect(readFileSync('.npmrc', 'utf8')).toBe('engine-strict=true\n');
  });

  // The lockfile says which packages carry install scripts: one missing from allowScripts is the warning on
  // the next `npm ci`, and an entry naming no such package is stale.
  it('allowScripts decides every lockfile package with an install script, and only those', () => {
    const packages = (JSON.parse(readFileSync('package-lock.json', 'utf8')) as { packages: Record<string, { hasInstallScript?: boolean }> })
      .packages;
    const withScripts = Object.entries(packages)
      .filter(([, entry]) => entry.hasInstallScript === true)
      .map(([path]) => path.slice(path.lastIndexOf('node_modules/') + 'node_modules/'.length));
    expect([withScripts.sort(), Object.keys({ ...manifest().allowScripts }).sort()]).toEqual([
      ['esbuild', 'fsevents', 'workerd'],
      ['esbuild', 'fsevents', 'workerd'],
    ]);
  });
});

/**
 * No workflow runs a tool through npx (shyden-labs/repo-template#248; SonarCloud
 * githubactions:S8543/S6505): when the installed copy is missing, npx fetches whatever the
 * registry serves at that moment, unpinned and unlocked. A workflow runs the project's own
 * binary from node_modules/.bin instead.
 */
const npxLines = (text: string): string[] =>
  withoutYamlQuotes(withoutYamlComments(text))
    .split('\n')
    .filter((line) => /(^|[\s;&|(])npx\s/.test(line))
    .map((line) => line.trim());

describe('no workflow fetches a tool through npx', () => {
  it('runs no npx in any workflow, judged over every workflow read', () => {
    const files = workflowFiles();
    expect(files.length).toBeGreaterThan(0);
    expect(files.flatMap((file) => npxLines(readFileSync(join(WORKFLOWS, file), 'utf8')).map((line) => `${file}: ${line}`))).toEqual([]);
  });

  it('names an npx run', () => {
    expect(npxLines('      - name: Browser\n        run: npx playwright install chromium\n')).toEqual([
      'run: npx playwright install chromium',
    ]);
  });

  it('names an npx after another command on the line', () => {
    expect(npxLines('        run: cd web && npx eslint .\n')).toEqual(['run: cd web && npx eslint .']);
  });

  it('reads no npx from a comment', () => {
    expect(npxLines('      # npx playwright install was here\n        run: node_modules/.bin/playwright install\n')).toEqual([]);
  });
});
