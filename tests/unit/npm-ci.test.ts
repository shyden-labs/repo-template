import { describe, it, expect, vi, beforeEach, afterAll } from 'vitest';
import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { readdirSync, readFileSync } from 'node:fs';
import { main, warnings } from '../../scripts/npm-ci.ts';
import { withoutYamlComments } from './source-text.ts';

// npm is stood in: a unit test starts no process.
vi.mock('node:child_process', () => ({ spawn: vi.fn() }));
vi.mock('../../scripts/tools.ts', () => ({ toolPath: (name: string) => `/fixed/${name}` }));
const started = vi.mocked(spawn);

/**
 * Every dependency install in CI fails on any warning npm prints (issue shyden-labs/repo-template#140;
 * global rule: warnings are build failures). `scripts/npm-ci.ts` runs `npm ci`,
 * streams its output to the log as it arrives (issue shyden-labs/repo-template#276: a stall names
 * its last download), and fails naming each warning line, or naming npm's exit when the install
 * itself failed.
 */

/** A stand-in npm: two output streams and the events a child process sends. */
class FakeNpm extends EventEmitter {
  readonly stdout = new PassThrough();
  readonly stderr = new PassThrough();
}

/** Starts main with a fake npm; `act` drives it, and the result is main's settled promise. */
async function run(act: (npm: FakeNpm) => void): Promise<number> {
  const npm = new FakeNpm();
  started.mockReturnValue(npm as never);
  const done = main();
  act(npm);
  return done;
}

/** npm writes each chunk, then exits. */
const finish =
  (chunks: { out?: string[]; err?: string[] }, code: number | null = 0, signal: string | null = null) =>
  (npm: FakeNpm) => {
    for (const chunk of chunks.out ?? []) npm.stdout.write(chunk);
    for (const chunk of chunks.err ?? []) npm.stderr.write(chunk);
    npm.stdout.end();
    npm.stderr.end();
    setImmediate(() => npm.emit('close', code, signal));
  };

describe('warnings', () => {
  it.each([
    ['npm warn', 'npm warn config production Use `--omit=dev` instead.'],
    ['npm WARN', 'npm WARN EBADENGINE Unsupported engine'],
    ['a deprecation', 'npm warn deprecated inflight@1.0.6: This module is not supported'],
    ['a node warning', '(node:4242) [DEP0040] DeprecationWarning: The `punycode` module is deprecated.'],
  ])('finds %s', (_, line) => {
    expect(warnings(`added 1 package\n${line}\n`)).toEqual([line]);
  });

  it('finds nothing in a clean install', () => {
    expect(warnings('\nadded 212 packages, and audited 213 packages in 3s\n\nfound 0 vulnerabilities\n')).toEqual([]);
  });

  it('does not take a package named after a warning for one', () => {
    expect(warnings('added npm-warn-checker@1.0.0\n')).toEqual([]);
  });
});

describe('main', () => {
  const out = vi.spyOn(process.stdout, 'write');
  const err = vi.spyOn(process.stderr, 'write');

  beforeEach(() => {
    started.mockReset();
    out.mockReset().mockReturnValue(true);
    err.mockReset().mockReturnValue(true);
  });

  afterAll(() => {
    out.mockRestore();
    err.mockRestore();
  });

  it('runs npm ci logging each finished download, and passes a clean install', async () => {
    await expect(run(finish({ out: ['added 212 packages\n'] }))).resolves.toBe(0);
    expect(started).toHaveBeenCalledWith('/fixed/npm', ['ci', '--loglevel', 'http'], { stdio: ['inherit', 'pipe', 'pipe'] });
  });

  it('passes each chunk to the log the moment it arrives, before npm exits', async () => {
    const npm = new FakeNpm();
    started.mockReturnValue(npm as never);
    const done = main();
    npm.stderr.write('npm http fetch GET 200 https://registry.npmjs.org/a 12ms\n');
    await new Promise((resolve) => setImmediate(resolve));
    expect(err).toHaveBeenCalledWith('npm http fetch GET 200 https://registry.npmjs.org/a 12ms\n');
    npm.stdout.write('added 1 package\n');
    await new Promise((resolve) => setImmediate(resolve));
    expect(out).toHaveBeenCalledWith('added 1 package\n');
    finish({})(npm);
    await expect(done).resolves.toBe(0);
  });

  it('does not count npm http lines as warnings', async () => {
    await expect(run(finish({ err: ['npm http cache a@https://registry.npmjs.org/a 0ms (cache hit)\n'] }))).resolves.toBe(0);
  });

  it('fails a warning on stderr, naming each line', async () => {
    await expect(run(finish({ err: ['npm warn deprecated a@1: gone\nnpm WARN b\n'] }))).rejects.toThrow(
      'npm ci printed 2 warning(s):\nnpm warn deprecated a@1: gone\nnpm WARN b',
    );
  });

  it('fails a warning on stdout', async () => {
    await expect(run(finish({ out: ['npm warn x\n'] }))).rejects.toThrow('npm ci printed 1 warning(s):\nnpm warn x');
  });

  it('finds a warning split across two chunks', async () => {
    await expect(run(finish({ err: ['npm wa', 'rn deprecated c@2: gone\n'] }))).rejects.toThrow(
      'npm ci printed 1 warning(s):\nnpm warn deprecated c@2: gone',
    );
  });

  it('fails closed on a failing install, naming the exit', async () => {
    await expect(run(finish({ err: ['npm error code EUSAGE\n'] }, 1))).rejects.toThrow('npm ci exited 1');
  });

  it('fails closed when npm is killed', async () => {
    await expect(run(finish({}, null, 'SIGKILL'))).rejects.toThrow('npm ci exited on SIGKILL');
  });

  it('fails closed when npm cannot start', async () => {
    await expect(run((npm) => npm.emit('error', new Error('spawn npm ENOENT')))).rejects.toThrow('npm ci did not run: spawn npm ENOENT');
  });
});

const WORKFLOWS = '.github/workflows';
const INSTALL = 'node scripts/npm-ci.ts';

/** Each `<file>:<line> <text>` that installs with npm other than through the script. */
function plainInstalls(file: string, text: string): string[] {
  return withoutYamlComments(text)
    .split('\n')
    .flatMap((line, i) => (/\bnpm\s+(?:ci|install|i)\b/.test(line) ? [`${file}:${i + 1} ${line.trim()}`] : []));
}

describe('every workflow installs through the script', () => {
  const workflows = readdirSync(WORKFLOWS).filter((f) => /\.ya?ml$/.test(f));

  it('finds no plain npm install in any workflow', () => {
    expect(workflows.flatMap((f) => plainInstalls(f, readFileSync(`${WORKFLOWS}/${f}`, 'utf8')))).toEqual([]);
  });

  it.each([
    ['npm ci', '      - run: npm ci\n'],
    ['npm install', '      - run: npm install\n'],
    ['npm i', '      - run: npm i --no-audit\n'],
    ['a multi-line run', '      - run: |\n          npm ci\n'],
  ])('refuses %s', (_, text) => {
    expect(plainInstalls('ci.yml', text)).toHaveLength(1);
  });

  it('allows the script and a comment naming npm ci', () => {
    expect(plainInstalls('ci.yml', `      # was npm ci\n      - run: ${INSTALL}\n`)).toEqual([]);
  });
});
