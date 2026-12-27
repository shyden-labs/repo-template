import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { validate } from '@actions/languageservice';
import { main, placeholdExpressions } from '../../scripts/workflow-lint/lint.ts';

// Shellcheck's process, the files and the network are stood in: a unit test starts no process and connects
// nowhere. GitHub's checker (@actions/languageservice) is stood in too: its published source maps name files it
// leaves out, so loading it makes Vite warn, and no warning is skipped (Shyden, 2026-12-08). The real checker runs
// on real files in CI, in self-test.yml's lint-pass and lint-fail scenarios.
vi.mock('@actions/languageservice', () => ({ validate: vi.fn() }));
vi.mock('node:child_process', () => ({ spawnSync: vi.fn() }));
vi.mock('node:fs', () => ({ existsSync: vi.fn(), readdirSync: vi.fn(), readFileSync: vi.fn(), statSync: vi.fn() }));
vi.mock('../../scripts/tools.ts', () => ({ toolPath: (name: string) => `/fixed/${name}` }));
const shellcheck = vi.mocked(spawnSync);
const checker = vi.mocked(validate);
type Diagnostic = Awaited<ReturnType<typeof validate>>[number];
const diagnostic = (line: number, character: number, message: Diagnostic['message']): Diagnostic => ({
  range: { start: { line, character }, end: { line, character: character + 1 } },
  message,
});
type Config = NonNullable<Parameters<typeof validate>[1]>;

/** The file reader and action reader the runner hands the checker, taken from one run over a clean file. */
async function readers(): Promise<{ files: NonNullable<Config['fileProvider']>; actions: NonNullable<Config['actionsMetadataProvider']> }> {
  const saved = files;
  files = { ...saved, 'readers.yml': CLEAN };
  await main(['readers.yml']);
  files = saved;
  const config = checker.mock.calls.at(-1)?.[1];
  if (config?.fileProvider === undefined || config.actionsMetadataProvider === undefined) throw new Error('the checker got no readers');
  return { files: config.fileProvider, actions: config.actionsMetadataProvider };
}

/** The repository the runner reads: path -> text. A folder is any prefix of a listed path. */
let files: Record<string, string> = {};
const isDir = (path: string) => Object.keys(files).some((file) => file.startsWith(`${path}/`));

let out: string[] = [];
let fetched: string[] = [];
/** The pauses between tries of a failed read, recorded instead of waited for. */
let pauses: number[] = [];
const pause = (ms: number) => {
  pauses.push(ms);
  return Promise.resolve();
};
/** URL -> the text served for it; any other URL answers 404. */
let served: Record<string, string> = {};

beforeEach(() => {
  files = {};
  out = [];
  fetched = [];
  pauses = [];
  served = {};
  vi.mocked(existsSync).mockImplementation((path) => String(path) in files || isDir(String(path)));
  vi.mocked(statSync).mockImplementation((path) => ({ isDirectory: () => isDir(String(path)) }) as ReturnType<typeof statSync>);
  vi.mocked(readdirSync).mockImplementation(((dir: string) =>
    Object.keys(files)
      .filter((file) => file.startsWith(`${dir}/`))
      .map((file) => file.slice(dir.length + 1))) as unknown as typeof readdirSync);
  vi.mocked(readFileSync).mockImplementation(((path: string) => {
    const text = files[path];
    if (text === undefined) throw new Error(`ENOENT: ${path}`);
    return text;
  }) as unknown as typeof readFileSync);
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string) => {
      fetched.push(url);
      const body = served[url];
      return Promise.resolve(
        body === undefined
          ? { ok: false, status: 404, text: () => Promise.resolve('') }
          : { ok: true, status: 200, text: () => Promise.resolve(body) },
      );
    }),
  );
  // No token by default: reads go to raw.githubusercontent.com unless a case sets one.
  vi.stubEnv('GITHUB_TOKEN', '');
  shellcheck.mockReturnValue({ status: 0, stdout: '{"comments":[]}', stderr: '' } as ReturnType<typeof spawnSync>);
  checker.mockReset();
  checker.mockResolvedValue([]);
  vi.spyOn(process.stdout, 'write').mockImplementation((text) => {
    out.push(String(text));
    return true;
  });
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const job = (body: string) => `on: push\njobs:\n  build:\n    runs-on: ubuntu-latest\n${body}`;
const CLEAN = job('    steps:\n      - run: echo hi\n');

describe('the workflow checker', () => {
  it('passes a clean workflow, exit 0, naming how many files it read', async () => {
    files = { '.github/workflows/ci.yml': CLEAN };
    expect(await main(['.github/workflows/ci.yml'])).toBe(0);
    expect(out.join('')).toBe('workflow-lint: 1 file clean\n');
  });

  it("hands GitHub's checker each file under its own path, with a file reader and an action reader", async () => {
    files = { '.github/workflows/ci.yml': CLEAN };
    await main(['.github/workflows/ci.yml']);
    const [document, config] = checker.mock.calls[0] ?? [];
    expect([document?.uri, document?.getText(), typeof config?.fileProvider, typeof config?.actionsMetadataProvider]).toEqual([
      '.github/workflows/ci.yml',
      CLEAN,
      'object',
      'object',
    ]);
  });

  it('fails on every diagnostic, warnings included, naming file, line and column, the message plain or marked up', async () => {
    files = { '.github/workflows/ci.yml': CLEAN };
    checker.mockResolvedValue([
      diagnostic(4, 4, "Unexpected value 'bogus'"),
      { ...diagnostic(5, 11, "Value 'nope' is not valid"), severity: 2 },
      diagnostic(0, 0, { kind: 'markdown', value: 'marked' }),
    ]);
    expect(await main(['.github/workflows/ci.yml'])).toBe(1);
    expect(out.join('')).toBe(
      ".github/workflows/ci.yml:5:5: Unexpected value 'bogus'\n" +
        ".github/workflows/ci.yml:6:12: Value 'nope' is not valid\n" +
        '.github/workflows/ci.yml:1:1: marked\n' +
        'workflow-lint: 3 findings\n',
    );
  });

  it('reads a ./ or $/ file from the repository', async () => {
    files = { '.github/workflows/reusable.yml': 'on: workflow_call\n' };
    expect(await (await readers()).files.getFileContent({ path: '.github/workflows/reusable.yml' })).toEqual({
      name: '.github/workflows/reusable.yml',
      content: 'on: workflow_call\n',
    });
  });

  it('reads a remote reusable workflow from its repository, and throws naming one that is not there', async () => {
    served = { 'https://raw.githubusercontent.com/acme/ci/v1/.github/workflows/r.yml': 'on: workflow_call\n' };
    const { files: reader } = await readers();
    const remote = (path: string) => ({ owner: 'acme', repository: 'ci', version: 'v1', path });
    expect(await reader.getFileContent(remote('.github/workflows/r.yml'))).toEqual({
      name: 'https://raw.githubusercontent.com/acme/ci/v1/.github/workflows/r.yml',
      content: 'on: workflow_call\n',
    });
    await expect(reader.getFileContent(remote('.github/workflows/gone.yml'))).rejects.toThrow(
      'no file at https://raw.githubusercontent.com/acme/ci/v1/.github/workflows/gone.yml',
    );
  });

  it("reads a remote action's action.yml as its metadata", async () => {
    served = {
      'https://raw.githubusercontent.com/acme/thing/v1/action.yml': 'name: t\ndescription: d\ninputs:\n  known:\n    description: k\n',
    };
    expect(await (await readers()).actions.fetchActionMetadata({ owner: 'acme', name: 'thing', ref: 'v1' })).toEqual({
      name: 't',
      description: 'd',
      inputs: { known: { description: 'k' } },
    });
  });

  it('falls back to action.yaml, reads an action in a subfolder of its repository, and answers nothing for one not there', async () => {
    served = { 'https://raw.githubusercontent.com/acme/thing/v1/sub/action.yaml': 'name: t\ndescription: d\n' };
    const { actions } = await readers();
    expect(await actions.fetchActionMetadata({ owner: 'acme', name: 'thing', ref: 'v1', path: 'sub' })).toEqual({
      name: 't',
      description: 'd',
    });
    expect(await actions.fetchActionMetadata({ owner: 'acme', name: 'gone', ref: 'v1' })).toBeUndefined();
    expect(fetched).toEqual([
      'https://raw.githubusercontent.com/acme/thing/v1/sub/action.yml',
      'https://raw.githubusercontent.com/acme/thing/v1/sub/action.yaml',
      'https://raw.githubusercontent.com/acme/gone/v1/action.yml',
      'https://raw.githubusercontent.com/acme/gone/v1/action.yaml',
    ]);
  });

  // The checker swallows an error its action reader throws and checks nothing (measured 2026-12-08: a 503 passed).
  // A failed read is a failed download, tried again (Shyden, 2026-12-13; shyden-labs/repo-template#471): 5 tries,
  // with exponential backoff and jitter (AWS Builders' Library, "Timeouts, retries, and backoff with jitter"), so an
  // outage of 5 minutes passes (shyden-labs/repo-template#486: a 503 outlasted 3 tries 15 s apart).
  it('fails naming the URL, the answer and the tries when every try of reading an action.yml errs, logging each try', async () => {
    const tries = vi.fn((url: string) => Promise.resolve({ ok: false, status: 503, url, text: () => Promise.resolve('') }));
    vi.stubGlobal('fetch', tries);
    files = { '.github/workflows/ci.yml': CLEAN };
    checker.mockImplementation(async (_document, config) => {
      expect(await config?.actionsMetadataProvider?.fetchActionMetadata({ owner: 'acme', name: 'thing', ref: 'v1' })).toBeUndefined();
      return [];
    });
    expect(await main(['.github/workflows/ci.yml'], pause, () => 0)).toBe(1);
    const url = 'https://raw.githubusercontent.com/acme/thing/v1/action.yml';
    expect(tries.mock.calls.map(([called]) => called)).toEqual([url, url, url, url, url]);
    expect(pauses).toEqual([20_000, 40_000, 80_000, 160_000]);
    for (const attempt of [1, 2, 3, 4, 5]) {
      expect(out).toContain(`::warning::reading ${url} answered HTTP 503, try ${attempt} of 5\n`);
    }
    expect(out).toContain(`.github/workflows/ci.yml: ${url} could not be read (HTTP 503 after 5 tries)\n`);
  });

  it('adds up to a quarter of each pause at random, so many runs do not try again at the same moment', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve({ ok: false, status: 503, text: () => Promise.resolve('') })),
    );
    files = { '.github/workflows/ci.yml': CLEAN };
    checker.mockImplementation(async (_document, config) => {
      await config?.actionsMetadataProvider?.fetchActionMetadata({ owner: 'acme', name: 'thing', ref: 'v1' });
      return [];
    });
    expect(await main(['.github/workflows/ci.yml'], pause, () => 1)).toBe(1);
    expect(pauses).toEqual([25_000, 50_000, 100_000, 200_000]);
  });

  it('names a read that never answered by its error once every try has failed', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.reject(new TypeError('fetch failed'))),
    );
    files = { '.github/workflows/ci.yml': CLEAN };
    checker.mockImplementation(async (_document, config) => {
      await config?.actionsMetadataProvider?.fetchActionMetadata({ owner: 'acme', name: 'thing', ref: 'v1' });
      return [];
    });
    expect(await main(['.github/workflows/ci.yml'], pause, () => 0)).toBe(1);
    expect(out).toContain(
      '.github/workflows/ci.yml: https://raw.githubusercontent.com/acme/thing/v1/action.yml could not be read (fetch failed after 5 tries)\n',
    );
  });

  // GitHub documents authenticated REST reads for higher rate limits than unauthenticated downloads ("Rate limits for
  // the REST API"); the raw media type answers the file itself ("REST API endpoints for repository contents").
  it('reads through the authenticated contents API when the job has a token', async () => {
    vi.stubEnv('GITHUB_TOKEN', 'ghs_test');
    const calls: [string, RequestInit | undefined][] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string, init?: RequestInit) => {
        calls.push([url, init]);
        return Promise.resolve({ ok: true, status: 200, text: () => Promise.resolve('on: workflow_call\n') });
      }),
    );
    const { files: reader } = await readers();
    expect(await reader.getFileContent({ owner: 'acme', repository: 'ci', version: 'v1', path: '.github/workflows/r.yml' })).toEqual({
      name: 'https://api.github.com/repos/acme/ci/contents/.github/workflows/r.yml?ref=v1',
      content: 'on: workflow_call\n',
    });
    expect(calls).toEqual([
      [
        'https://api.github.com/repos/acme/ci/contents/.github/workflows/r.yml?ref=v1',
        { headers: { Accept: 'application/vnd.github.raw+json', Authorization: 'Bearer ghs_test', 'X-GitHub-Api-Version': '2022-11-28' } },
      ],
    ]);
  });

  // Measured 2026-12-27 (shyden-labs/playwright-devices#232): after a 503 the checker reported "Unable to find
  // reusable workflow", hiding the cause.
  it('names a remote reusable workflow it could not read, in place of the checker\'s "Unable to find reusable workflow"', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve({ ok: false, status: 503, text: () => Promise.resolve('') })),
    );
    files = { '.github/workflows/ci.yml': CLEAN };
    checker.mockImplementation(async (_document, config) => {
      await config?.fileProvider
        ?.getFileContent({ owner: 'acme', repository: 'ci', version: 'v1', path: '.github/workflows/r.yml' })
        .catch(() => undefined);
      return [diagnostic(23, 10, 'Unable to find reusable workflow'), diagnostic(4, 4, "Unexpected value 'bogus'")];
    });
    expect(await main(['.github/workflows/ci.yml'], pause, () => 0)).toBe(1);
    const text = out.join('');
    expect(text).toContain(
      '.github/workflows/ci.yml: https://raw.githubusercontent.com/acme/ci/v1/.github/workflows/r.yml could not be read (HTTP 503 after 5 tries)\n',
    );
    expect(text).toContain(".github/workflows/ci.yml:5:5: Unexpected value 'bogus'\n");
    expect(text).not.toContain('Unable to find reusable workflow');
  });

  it('passes when a later try of a failed read succeeds, and tries a read that never answered again too', async () => {
    const url = 'https://raw.githubusercontent.com/acme/thing/v1/action.yml';
    const answers = [
      () => Promise.reject(new TypeError('fetch failed')),
      () => Promise.resolve({ ok: false, status: 503, text: () => Promise.resolve('') }),
      () => Promise.resolve({ ok: true, status: 200, text: () => Promise.resolve('name: t\ndescription: d\n') }),
    ];
    vi.stubGlobal(
      'fetch',
      vi.fn(() => (answers.shift() ?? (() => Promise.reject(new Error('read too often'))))()),
    );
    files = { '.github/workflows/ci.yml': CLEAN };
    checker.mockImplementation(async (_document, config) => {
      expect(await config?.actionsMetadataProvider?.fetchActionMetadata({ owner: 'acme', name: 'thing', ref: 'v1' })).toEqual({
        name: 't',
        description: 'd',
      });
      return [];
    });
    expect(await main(['.github/workflows/ci.yml'], pause, () => 0)).toBe(0);
    expect(out).toContain(`::warning::reading ${url} failed: fetch failed, try 1 of 5\n`);
    expect(out).toContain(`::warning::reading ${url} answered HTTP 503, try 2 of 5\n`);
    expect(pauses).toEqual([20_000, 40_000]);
  });

  it('reads each URL once in a run, however many files and steps use it (shyden-labs/repo-template#471)', async () => {
    served = { 'https://raw.githubusercontent.com/acme/thing/v1/action.yml': 'name: t\ndescription: d\n' };
    files = { '.github/workflows/a.yml': CLEAN, '.github/workflows/b.yml': CLEAN };
    checker.mockImplementation(async (_document, config) => {
      await config?.actionsMetadataProvider?.fetchActionMetadata({ owner: 'acme', name: 'thing', ref: 'v1' });
      await config?.actionsMetadataProvider?.fetchActionMetadata({ owner: 'acme', name: 'thing', ref: 'v1' });
      return [];
    });
    expect(await main(['.github/workflows'], pause)).toBe(0);
    expect(fetched).toEqual(['https://raw.githubusercontent.com/acme/thing/v1/action.yml']);
  });

  it('sends each bash run: script to shellcheck, with every ${{ }} replaced by a placeholder, and maps a finding to its line in the file', async () => {
    shellcheck.mockReturnValue({
      status: 1,
      stdout: JSON.stringify({
        comments: [{ line: 2, column: 6, level: 'info', code: 2086, message: 'Double quote to prevent globbing and word splitting.' }],
      }),
      stderr: '',
    } as ReturnType<typeof spawnSync>);
    files = {
      '.github/workflows/ci-12.yml': job(
        '    steps:\n      - name: Greet\n        run: |\n          echo ${{ github.sha }}\n          echo $1\n',
      ),
    };
    expect(await main(['.github/workflows/ci-12.yml'])).toBe(1);
    expect(shellcheck).toHaveBeenCalledWith('/fixed/shellcheck', ['--format=json1', '--shell=bash', '-'], {
      input: 'echo GHA_EXPR\necho $1\n',
      encoding: 'utf8',
    });
    expect(out.join('')).toBe(
      '.github/workflows/ci-12.yml:9: job build, step Greet: SC2086 (info): Double quote to prevent globbing and word splitting.\nworkflow-lint: 1 finding\n',
    );
  });

  it('maps a one-line run: to its own line, naming an unnamed step by its number', async () => {
    shellcheck.mockReturnValue({
      status: 1,
      stdout: JSON.stringify({
        comments: [{ line: 1, column: 6, level: 'warning', code: 2154, message: 'x is referenced but not assigned.' }],
      }),
      stderr: '',
    } as ReturnType<typeof spawnSync>);
    files = { '.github/workflows/ci-13.yml': job('    steps:\n      - run: echo hi\n      - run: echo $x\n') };
    expect(await main(['.github/workflows/ci-13.yml'])).toBe(1);
    expect(out).toContain('.github/workflows/ci-13.yml:7: job build, step 2: SC2154 (warning): x is referenced but not assigned.\n');
  });

  it("takes the shell from the step, then the job's defaults, then the workflow's, and checks only bash and sh", async () => {
    files = {
      '.github/workflows/ci-14.yml':
        'on: push\ndefaults:\n  run:\n    shell: sh\njobs:\n  a:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo workflow\n' +
        '  b:\n    runs-on: ubuntu-latest\n    defaults:\n      run:\n        shell: bash -e {0}\n    steps:\n      - run: echo job\n' +
        '      - run: Write-Output step\n        shell: pwsh\n      - id: py\n        run: print(1)\n        shell: python\n',
    };
    expect(await main(['.github/workflows/ci-14.yml'])).toBe(0);
    expect(shellcheck.mock.calls.map(([, args, options]) => [(args as string[])[1], (options as { input: string }).input])).toEqual([
      ['--shell=sh', 'echo workflow'],
      ['--shell=bash', 'echo job'],
    ]);
  });

  it('checks a composite action under .github/actions/, naming its step', async () => {
    shellcheck.mockReturnValue({
      status: 1,
      stdout: JSON.stringify({ comments: [{ line: 1, column: 6, level: 'info', code: 2086, message: 'Double quote.' }] }),
      stderr: '',
    } as ReturnType<typeof spawnSync>);
    files = {
      '.github/actions/setup-15/action.yml':
        'name: s\ndescription: d\nruns:\n  using: composite\n  steps:\n    - id: go\n      run: echo $1\n      shell: bash\n',
    };
    expect(await main(['.github/actions'])).toBe(1);
    expect(out.join('')).toBe(
      '.github/actions/setup-15/action.yml:7: action, step go: SC2086 (info): Double quote.\nworkflow-lint: 1 finding\n',
    );
  });

  it('sends shellcheck nothing for a step with no run: script, or one that is not text', async () => {
    files = { '.github/workflows/ci-uses.yml': job('    steps:\n      - uses: actions/checkout@v6\n      - run: 5\n') };
    expect(await main(['.github/workflows/ci-uses.yml'])).toBe(0);
    expect(shellcheck).not.toHaveBeenCalled();
  });

  it('leaves a composite run: step with no shell to the checker, sending nothing to shellcheck', async () => {
    files = { '.github/actions/setup-16/action.yml': 'name: s\ndescription: d\nruns:\n  using: composite\n  steps:\n    - run: echo hi\n' };
    expect(await main(['.github/actions/setup-16/action.yml'])).toBe(0);
    expect(shellcheck).not.toHaveBeenCalled();
  });

  it('fails naming the step when shellcheck itself cannot run', async () => {
    shellcheck.mockReturnValue({ status: 3, stdout: '', stderr: 'bad flag' } as ReturnType<typeof spawnSync>);
    files = { '.github/workflows/ci-17.yml': CLEAN };
    expect(await main(['.github/workflows/ci-17.yml'])).toBe(1);
    expect(out[0]).toBe('.github/workflows/ci-17.yml:6: job build, step 1: shellcheck exited 3: bad flag\n');
  });

  it('fails naming the step when shellcheck cannot start', async () => {
    shellcheck.mockReturnValue({ status: null, stdout: '', stderr: '', error: new Error('spawn ENOENT') } as ReturnType<typeof spawnSync>);
    files = { '.github/workflows/ci-18.yml': CLEAN };
    expect(await main(['.github/workflows/ci-18.yml'])).toBe(1);
    expect(out[0]).toBe('.github/workflows/ci-18.yml:6: job build, step 1: shellcheck exited null: spawn ENOENT\n');
  });

  it('fails naming the file when shellcheck answers with something that is not its JSON', async () => {
    shellcheck.mockReturnValue({ status: 1, stdout: 'not json', stderr: '' } as ReturnType<typeof spawnSync>);
    files = { '.github/workflows/ci-garbled.yml': CLEAN };
    expect(await main(['.github/workflows/ci-garbled.yml'])).toBe(1);
    expect(out[0]).toMatch(/^\.github\/workflows\/ci-garbled\.yml: Unexpected token/);
  });

  it('leaves a misshapen file to the checker: a root, a job or a step that is not a mapping sends nothing to shellcheck and raises no error of its own', async () => {
    files = {
      'odd/root.yml': 'just text\n',
      'odd/job.yml': 'on: push\njobs:\n  a: nope\n',
      'odd/step.yml': job('    steps:\n      - just-a-string\n'),
    };
    expect(await main(['odd'])).toBe(0);
    expect(shellcheck).not.toHaveBeenCalled();
    expect(out.join('')).toBe('workflow-lint: 3 files clean\n');
  });

  it('reads every .yml and .yaml file in a folder, its subfolders included, and nothing else', async () => {
    files = { 'w/a.yml': CLEAN, 'w/b.yaml': CLEAN, 'w/sub/c.yml': CLEAN, 'w/readme.md': 'not yaml' };
    expect(await main(['w'])).toBe(0);
    expect(out.join('')).toBe('workflow-lint: 3 files clean\n');
  });

  it('fails naming a path that does not exist', async () => {
    files = { '.github/workflows/ci-20.yml': CLEAN };
    expect(await main(['.github/workflows/ci-20.yml', 'nowhere'])).toBe(1);
    expect(out.join('')).toBe('nowhere: no such file or folder\nworkflow-lint: 1 finding\n');
  });

  // GitHub's "Require lockfile" policy refuses to start any workflow the lockfile does not list, even one with no
  // uses:, and then no job runs to say why (shyden-labs/repo-template#364).
  const LOCK =
    "version: 'v0.0.3'\nworkflows:\n    '.github/workflows/listed.yml':\n        - 'actions/checkout@v7.0.1'\n    '.github/workflows/bare.yml': []\n";

  it("fails naming a workflow that the folder's actions.lock does not list", async () => {
    files = {
      '.github/workflows/actions.lock': LOCK,
      '.github/workflows/listed.yml': CLEAN,
      '.github/workflows/bare.yml': CLEAN,
      '.github/workflows/new.yml': CLEAN,
    };
    expect(await main(['.github/workflows'])).toBe(1);
    expect(out.join('')).toBe(
      '.github/workflows/new.yml: not in .github/workflows/actions.lock, so GitHub will not start it; run gh actions-lock\n' +
        'workflow-lint: 1 finding\n',
    );
  });

  it('fails naming every workflow when the lockfile lists none', async () => {
    files = { '.github/workflows/actions.lock': "version: 'v0.0.3'\n", '.github/workflows/new.yml': CLEAN };
    expect(await main(['.github/workflows/new.yml'])).toBe(1);
    expect(out.join('')).toBe(
      '.github/workflows/new.yml: not in .github/workflows/actions.lock, so GitHub will not start it; run gh actions-lock\n' +
        'workflow-lint: 1 finding\n',
    );
  });

  it('passes a workflow the lockfile lists, and checks nothing where there is no lockfile or outside a workflows folder', async () => {
    files = { '.github/workflows/actions.lock': LOCK, '.github/workflows/listed.yml': CLEAN, 'w/a.yml': CLEAN };
    expect(await main(['.github/workflows/listed.yml', 'w'])).toBe(0);
    files = { 'other/.github/workflows/new.yml': CLEAN };
    expect(await main(['other/.github/workflows/new.yml'])).toBe(0);
    expect(out.join('')).toBe('workflow-lint: 2 files clean\nworkflow-lint: 1 file clean\n');
  });

  it('fails when given no path, or a folder with no workflow in it', async () => {
    expect(await main([])).toBe(1);
    files = { 'w/readme.md': 'x' };
    expect(await main(['w'])).toBe(1);
    expect(out.join('')).toBe('usage: npm run workflow-lint -- <file or folder>...\nworkflow-lint: no workflow or action file in w\n');
  });
});

describe('placeholdExpressions', () => {
  it('replaces each ${{ }} with a plain word, keeping every line where it was', () => {
    expect(placeholdExpressions('a ${{ x }} b ${{\n y }}\nc')).toBe('a GHA_EXPR b GHA_EXPR\n\nc');
  });
});
