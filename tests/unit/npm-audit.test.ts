import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { existsSync, readFileSync } from 'node:fs';
import { audit, findings, judge, main, parseExceptions, type Exception } from '../../scripts/npm-audit.ts';
import { withoutYamlComments } from './source-text.ts';

// npm is stood in: a unit test starts no process.
vi.mock('node:child_process', () => ({ spawn: vi.fn() }));
vi.mock('../../scripts/tools.ts', () => ({ toolPath: (name: string) => `/fixed/${name}` }));
// The project's audit-exceptions.json is stood in; every other file is read as it is.
vi.mock('node:fs', async (importOriginal) => {
  const fs = await importOriginal<typeof import('node:fs')>();
  return { ...fs, existsSync: vi.fn(fs.existsSync), readFileSync: vi.fn(fs.readFileSync) };
});
const started = vi.mocked(spawn);
const real = await vi.importActual<typeof import('node:fs')>('node:fs');

/**
 * The dependency audit honours a dated exception the project owns (issue shyden-labs/repo-template#464).
 * `scripts/npm-audit.ts` runs `npm audit --json` and fails on every advisory of level low or above,
 * naming it, unless the project's `audit-exceptions.json` lists that advisory for that package with an
 * `expires` date not yet reached (`expires` is the first day it no longer holds). An expired exception
 * fails, and so does one that matches no advisory.
 */

/** One advisory as `npm audit --json` (report version 2) gives it in a package's `via`. */
function advisory(ghsa: string, name: string, severity = 'moderate') {
  return { source: 1, name, dependency: name, title: `${name} flaw`, url: `https://github.com/advisories/${ghsa}`, severity, range: '<9' };
}

/** A report with the given packages, each with its `via` list. */
function report(vulnerabilities: Record<string, unknown[]>) {
  return {
    auditReportVersion: 2,
    vulnerabilities: Object.fromEntries(
      Object.entries(vulnerabilities).map(([name, via]) => [name, { name, severity: 'moderate', via, effects: [] }]),
    ),
  };
}

const DOMUTILS = 'GHSA-42h4-gpjh-8xhf';
const OTHER = 'GHSA-qx47-vpjg-465w';

/** The text of an audit-exceptions.json holding these exceptions, as a project commits it. */
function file(...exceptions: Exception[]): string {
  return JSON.stringify({ exceptions }, null, 2);
}

function exception(overrides: Partial<Exception> = {}): Exception {
  return {
    advisory: DOMUTILS,
    package: 'domutils',
    expires: '2027-02-01',
    ticket: 'shyden-labs/shydesk#440',
    why: 'no usable fix',
    ...overrides,
  };
}

describe('findings', () => {
  it('lists each advisory a package carries, with its GHSA id from the advisory link', () => {
    expect(findings(report({ domutils: [advisory(DOMUTILS, 'domutils', 'high')] }))).toEqual([
      { advisory: DOMUTILS, package: 'domutils', severity: 'high', title: 'domutils flaw' },
    ]);
  });

  it('leaves out a package that is only vulnerable through another, which is listed with its own advisory', () => {
    expect(findings(report({ cheerio: ['domutils'], domutils: [advisory(DOMUTILS, 'domutils')] }))).toEqual([
      { advisory: DOMUTILS, package: 'domutils', severity: 'moderate', title: 'domutils flaw' },
    ]);
  });

  it('leaves out an advisory of level info, as --audit-level=low did', () => {
    expect(findings(report({ a: [advisory(OTHER, 'a', 'info')] }))).toEqual([]);
  });

  it('lists the same advisory once, when two packages name it', () => {
    const one = advisory(DOMUTILS, 'domutils');
    expect(findings(report({ domutils: [one], other: [one] }))).toHaveLength(1);
  });

  it('finds nothing in a clean report', () => {
    expect(findings(report({}))).toEqual([]);
  });

  it('fails naming npm’s error when the audit itself failed', () => {
    expect(() => findings({ error: { code: 'ENOAUDIT', summary: 'audit endpoint returned an error' } })).toThrow(
      /npm audit failed: ENOAUDIT audit endpoint returned an error/,
    );
  });

  it('fails on a report it does not know', () => {
    expect(() => findings({ auditReportVersion: 1 })).toThrow(/not an npm audit report \(version 2\)/);
  });
});

describe('parseExceptions', () => {
  it('reads the exceptions list', () => {
    expect(parseExceptions(file(exception()))).toEqual([exception()]);
  });

  it.each([
    ['advisory', { advisory: 'CVE-2026-1' }, /advisory must be a GHSA id/],
    ['package', { package: '' }, /package must be named/],
    ['expires', { expires: '1 Feb 2027' }, /expires must be a date, YYYY-MM-DD/],
    ['ticket', { ticket: '' }, /ticket must be named/],
    ['why', { why: '' }, /why must be given/],
  ])('refuses an exception with no proper %s, naming it', (_field, change, message) => {
    expect(() => parseExceptions(file(exception(change)))).toThrow(message);
  });

  it.each([['[]'], ['{}'], ['{"exceptions": {}}']])('refuses %s, which is not an object with an exceptions list', (text) => {
    expect(() => parseExceptions(text)).toThrow(/audit-exceptions.json must be an object with an "exceptions" list/);
  });
});

describe('judge', () => {
  const found = [{ advisory: DOMUTILS, package: 'domutils', severity: 'moderate', title: 'domutils flaw' }];

  it('fails on each advisory no exception lists, naming it', () => {
    expect(judge(found, [], '2026-12-26')).toEqual([`${DOMUTILS} in domutils (moderate): domutils flaw`]);
  });

  it('passes an advisory excepted for its package until a date not yet passed', () => {
    expect(judge(found, [exception()], '2026-12-26')).toEqual([]);
  });

  it('still passes it on the day before it expires', () => {
    expect(judge(found, [exception()], '2027-01-31')).toEqual([]);
  });

  it('fails an exception from its expiry day, the first day it no longer holds, naming it, its date and its ticket', () => {
    expect(judge(found, [exception()], '2027-02-01')).toEqual([
      `${DOMUTILS} in domutils (moderate): domutils flaw`,
      `the exception for ${DOMUTILS} in domutils expired on 2027-02-01 (shyden-labs/shydesk#440)`,
    ]);
  });

  it('does not let an exception for one package cover the same advisory in another', () => {
    expect(judge(found, [exception({ package: 'cheerio' })], '2026-12-26')).toContain(`${DOMUTILS} in domutils (moderate): domutils flaw`);
  });

  it('fails an exception that matches no advisory any more, naming it', () => {
    expect(judge([], [exception()], '2026-12-26')).toEqual([
      `the exception for ${DOMUTILS} in domutils matches no advisory: remove it (shyden-labs/shydesk#440)`,
    ]);
  });
});

/** A stand-in npm: two output streams and the events a child process sends. */
class FakeNpm extends EventEmitter {
  readonly stdout = new PassThrough();
  readonly stderr = new PassThrough();
}

/** Starts a fake npm that prints `output` and closes with `status`, or with `signal` when it is killed. */
function fakeNpm(output: string, status: number | null, signal: string | null = null): void {
  started.mockImplementation((() => {
    const npm = new FakeNpm();
    setImmediate(() => {
      npm.stdout.end(output);
      npm.stderr.end();
      npm.emit('close', status, signal);
    });
    return npm;
  }) as never);
}

/** Runs the audit against a fake npm that prints `output` and exits with `status`. */
function run(output: string, status: number, exceptions?: string): Promise<number> {
  fakeNpm(output, status);
  return audit({ exceptions, today: '2026-12-26' });
}

describe('audit', () => {
  beforeEach(() => {
    started.mockReset();
    vi.spyOn(process.stdout, 'write').mockReturnValue(true);
  });

  it('runs npm audit --json', async () => {
    await run(JSON.stringify(report({})), 0);
    expect(started).toHaveBeenCalledWith('/fixed/npm', ['audit', '--json'], expect.anything());
  });

  it('passes a clean tree, with no exceptions file, as before', async () => {
    await expect(run(JSON.stringify(report({})), 0)).resolves.toBe(0);
  });

  it('fails an advisory, naming it, when there is no exceptions file', async () => {
    await expect(run(JSON.stringify(report({ domutils: [advisory(DOMUTILS, 'domutils')] })), 1)).rejects.toThrow(
      new RegExp(`${DOMUTILS} in domutils`),
    );
  });

  it('passes an excepted advisory although npm exits 1 for it', async () => {
    const exceptions = file(exception());
    await expect(run(JSON.stringify(report({ domutils: [advisory(DOMUTILS, 'domutils')] })), 1, exceptions)).resolves.toBe(0);
  });

  it('fails closed when npm prints no report', async () => {
    await expect(run('', 1)).rejects.toThrow(/npm audit printed no report \(exit 1\)/);
  });

  it('fails closed, naming the signal, when npm is killed', async () => {
    fakeNpm('', null, 'SIGKILL');
    await expect(audit({ today: '2026-12-26' })).rejects.toThrow(/npm audit printed no report \(exit SIGKILL\)/);
  });

  it('fails closed, naming why, when npm cannot start', async () => {
    started.mockImplementation((() => {
      const npm = new FakeNpm();
      setImmediate(() => npm.emit('error', new Error('spawn /fixed/npm ENOENT')));
      return npm;
    }) as never);
    await expect(audit({ today: '2026-12-26' })).rejects.toThrow(/npm audit did not run: spawn \/fixed\/npm ENOENT/);
  });
});

describe('main', () => {
  beforeEach(() => {
    started.mockReset();
    vi.spyOn(process.stdout, 'write').mockReturnValue(true);
  });

  afterEach(() => {
    vi.mocked(existsSync).mockImplementation(real.existsSync);
    vi.mocked(readFileSync).mockImplementation(real.readFileSync);
  });

  it('excepts nothing when the project has no audit-exceptions.json', async () => {
    vi.mocked(existsSync).mockImplementation((path) => path !== 'audit-exceptions.json');
    fakeNpm(JSON.stringify(report({ domutils: [advisory(DOMUTILS, 'domutils')] })), 1);
    await expect(main()).rejects.toThrow(new RegExp(`${DOMUTILS} in domutils`));
  });

  it("reads the project's audit-exceptions.json from its folder", async () => {
    vi.mocked(existsSync).mockImplementation((path) => path === 'audit-exceptions.json');
    vi.mocked(readFileSync).mockImplementation(((path: string) => {
      if (path !== 'audit-exceptions.json') throw new Error(`read ${path}`);
      return file(exception());
    }) as never);
    fakeNpm(JSON.stringify(report({ domutils: [advisory(DOMUTILS, 'domutils')] })), 1);
    await expect(main()).resolves.toBe(0);
  });
});

describe('checks.yml', () => {
  const workflow = withoutYamlComments(readFileSync('.github/workflows/checks.yml', 'utf8'));

  it('audits through the template’s script, from the template root', () => {
    expect(workflow).toContain('run: node "$TEMPLATE_ROOT/scripts/npm-audit.ts"');
    expect(workflow).not.toContain('npm audit --audit-level');
  });
});

describe('docs/adopting.md', () => {
  it('says how a project excepts an advisory: Shyden’s approval, its ticket and an expiry date', () => {
    const guide = readFileSync('docs/adopting.md', 'utf8');
    expect(guide).toContain('### An advisory with no usable fix');
    expect(guide).toContain('`audit-exceptions.json`');
    expect(guide).toContain('Shyden approves each exception');
  });
});
