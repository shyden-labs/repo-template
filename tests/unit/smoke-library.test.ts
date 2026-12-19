import { describe, expect, it } from 'vitest';
import { type Result, type Run, USAGE, entries, main, problems } from '../../scripts/smoke-library.ts';

/** The smoke test of a published library (shyden-labs/repo-template#440), with npm and node stood in. */
const NAME = '@shyden-labs/thing';
const ok = (stdout = ''): Result => ({ status: 0, stdout, stderr: '' });
const bad = (stderr: string): Result => ({ status: 1, stdout: '', stderr });

/** Answers each call by the first key its command line holds, and success when none does; keeps every command line. */
function stand(answers: Record<string, Result> = {}): { run: Run; calls: string[] } {
  const calls: string[] = [];
  const run: Run = (command, args) => {
    const line = [command, ...args].join(' ');
    calls.push(line);
    const key = Object.keys(answers).find((part) => line.includes(part));
    return key === undefined ? ok() : (answers[key] ?? ok());
  };
  return { run, calls };
}

describe('the entries of a package', () => {
  it.each([
    ['no exports', undefined, [NAME]],
    ['one file', './index.js', [NAME]],
    ['conditions only', { types: './index.d.ts', default: './index.js' }, [NAME]],
    ['named entries', { '.': './index.js', './phones': { default: './phones.js' } }, [NAME, `${NAME}/phones`]],
    ['an entry closed with null', { '.': './index.js', './internal': null }, [NAME]],
  ])('with %s are read', (_case, exported, expected) => {
    expect(entries(NAME, exported)).toEqual(expected);
  });

  it('holding a pattern are refused by name, since its files are not listed', () => {
    expect(() => entries(NAME, { './*': './dist/*.js' })).toThrow('./*');
  });
});

describe('the checks on an installed package', () => {
  const library = {
    name: NAME,
    exports: { '.': './index.js', './phones': './phones.js', './package.json': './package.json' },
    bin: { thing: 'cli.js' },
  };

  it('install the version, import every entry and ask each command for its help', () => {
    const { run, calls } = stand();
    expect(problems(`${NAME}@1.2.3`, library, '/empty', run)).toEqual([]);
    expect(calls).toHaveLength(5);
    expect(calls[0]).toMatch(/npm install .*@shyden-labs\/thing@1\.2\.3$/);
    expect(calls[1]).toContain(`import("${NAME}")`);
    expect(calls[2]).toContain(`import("${NAME}/phones")`);
    expect(calls[3]).toContain(`import("${NAME}/package.json", { with: { type: "json" } })`);
    expect(calls[4]).toBe('/empty/node_modules/.bin/thing --help');
  });

  it('run in the empty folder', () => {
    const folders = new Set<string>();
    problems(`${NAME}@1.2.3`, library, '/empty', (_command, _args, cwd) => {
      folders.add(cwd);
      return ok();
    });
    expect([...folders]).toEqual(['/empty']);
  });

  it('stop at an install that fails, with what npm said', () => {
    const { run, calls } = stand({ ' install ': bad('ETARGET') });
    expect(problems(`${NAME}@1.2.3`, library, '/empty', run)).toEqual([`${NAME}@1.2.3 does not install: ETARGET`]);
    expect(calls).toHaveLength(1);
  });

  it('name every entry and command that fails, not the first alone', () => {
    const { run } = stand({ '/phones"': bad('no phones'), '--help': bad('unknown argument') });
    expect(problems(`${NAME}@1.2.3`, library, '/empty', run)).toEqual([
      `${NAME}/phones does not import: no phones`,
      'thing --help does not end with success: unknown argument',
    ]);
  });

  it('count a process that a signal ended as a failure', () => {
    const { run } = stand({ '--help': { status: null, stdout: '', stderr: '' } });
    expect(problems(`${NAME}@1.2.3`, library, '/empty', run)).toEqual(['thing --help does not end with success: ']);
  });

  it('need no command from a package that has none', () => {
    const { run, calls } = stand();
    expect(problems(`${NAME}@1.2.3`, { name: NAME }, '/empty', run)).toEqual([]);
    expect(calls).toHaveLength(2);
  });
});

describe('the smoke test', () => {
  const shown = ok(JSON.stringify({ name: NAME, version: '1.2.3', exports: { '.': './index.js' }, bin: { thing: 'cli.js' } }));

  it('passes a package npm shows that works, and says what it checked', () => {
    const { run, calls } = stand({ ' view ': shown });
    const lines: string[] = [];
    expect(main([NAME, '1.2.3'], run, (line) => lines.push(line))).toBe(0);
    expect(calls[0]).toContain(`view ${NAME}@1.2.3 `);
    expect(calls).toHaveLength(4);
    expect(lines).toEqual([`${NAME}@1.2.3 installs; entries imported: 1, commands answering --help: 1`]);
  });

  it('fails when npm does not show that version', () => {
    const { run, calls } = stand({ ' view ': bad('E404') });
    const lines: string[] = [];
    expect(main([NAME, '1.2.3'], run, (line) => lines.push(line))).toBe(1);
    expect(calls).toHaveLength(1);
    expect(lines).toEqual([`::error title=smoke-library::npm does not show ${NAME}@1.2.3: E404`]);
  });

  it('fails with one annotation for each problem, on one line', () => {
    const { run } = stand({ ' view ': shown, 'import(': bad('first\nsecond'), '--help': bad('x') });
    const lines: string[] = [];
    expect(main([NAME, '1.2.3'], run, (line) => lines.push(line))).toBe(1);
    expect(lines).toEqual([
      `::error title=smoke-library::${NAME} does not import: first%0Asecond`,
      '::error title=smoke-library::thing --help does not end with success: x',
    ]);
  });

  it.each([
    ['nothing', []],
    ['no version', [NAME]],
    ['a range', [NAME, '^1.2.3']],
    ['a tag', [NAME, 'latest']],
    ['an option for a name', ['--registry=https://example.com', '1.2.3']],
    ['too much', [NAME, '1.2.3', 'more']],
  ])('refuses %s', (_case, args) => {
    expect(() => main(args, stand().run)).toThrow(USAGE);
  });

  it('takes a pre-release version', () => {
    const { run } = stand({ ' view ': shown });
    expect(main([NAME, '1.2.3-beta.1'], run, () => undefined)).toBe(0);
  });
});
