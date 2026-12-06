import { describe, it, expect, vi } from 'vitest';
import { appendFileSync, readFileSync } from 'node:fs';
import { liveDeps, main, type Deps } from '../../scripts/smoke-needs-browser.ts';

// The file system is stood in: a unit test touches no real file.
vi.mock('node:fs', () => ({ readFileSync: vi.fn(() => 'text'), appendFileSync: vi.fn() }));

/**
 * Whether the smoke needs a browser (shyden-labs/repo-template#254, for shyden-labs/shydesk#340): only
 * a `ready` check opens one, so smoke.yml installs it only then, read through the smoke's own parser.
 */
const page = { kind: 'page', name: 'home page', path: '/', marker: 'Welcome' };
const ready = { kind: 'ready', name: 'support status', path: '/', role: 'status', label: 'Support status', text: 'Ready' };
const plan = (checks: unknown[]) => JSON.stringify({ ceilingSeconds: 30, checks });

function deps(text: string) {
  const outputs: string[][] = [];
  const lines: string[] = [];
  const reads: string[] = [];
  const d: Deps = {
    readFile: (file) => {
      reads.push(file);
      return text;
    },
    output: (name, value) => outputs.push([name, value]),
    log: (line) => lines.push(line),
  };
  return { d, outputs, lines, reads };
}

describe('smoke-needs-browser', () => {
  it('answers true when a ready check is declared', () => {
    const { d, outputs, lines } = deps(plan([page, ready]));
    expect(main([], { SMOKE_CHECKS: 'checks.json' }, d)).toBe(0);
    expect(outputs).toEqual([['browser', 'true']]);
    expect(lines).toEqual(['checks.json declares a ready check, so the browser is installed']);
  });

  it('answers false when only page and sign-in checks are declared', () => {
    const { d, outputs, lines } = deps(plan([page]));
    expect(main([], { SMOKE_CHECKS: 'checks.json' }, d)).toBe(0);
    expect(outputs).toEqual([['browser', 'false']]);
    expect(lines).toEqual(['checks.json declares no ready check, so no browser is installed']);
  });

  it('reads smoke-checks.json when no file is named, as the smoke does', () => {
    const { d, reads } = deps(plan([page]));
    main([], {}, d);
    expect(reads).toEqual(['smoke-checks.json']);
  });

  it('fails naming each problem in a checks file the smoke would refuse', () => {
    const { d, outputs, lines } = deps('{"ceilingSeconds": 30}');
    expect(main([], { SMOKE_CHECKS: 'checks.json' }, d)).toBe(1);
    expect(outputs).toEqual([]);
    expect(lines.length).toBeGreaterThan(0);
    expect(lines.every((line) => line.startsWith('::error'))).toBe(true);
  });
});

describe('liveDeps', () => {
  it('reads a file as text', () => {
    expect(liveDeps().readFile('checks.json')).toBe('text');
    expect(readFileSync).toHaveBeenCalledWith('checks.json', 'utf8');
  });

  it("writes the answer to the step's output file", () => {
    vi.stubEnv('GITHUB_OUTPUT', '/runner/output');
    liveDeps().output('browser', 'true');
    expect(appendFileSync).toHaveBeenCalledWith('/runner/output', 'browser=true\n');
    vi.unstubAllEnvs();
  });

  it('refuses to answer with no output file', () => {
    vi.stubEnv('GITHUB_OUTPUT', '');
    expect(() => {
      liveDeps().output('browser', 'true');
    }).toThrow('GITHUB_OUTPUT is not set, so the answer cannot reach the install step');
    vi.unstubAllEnvs();
  });

  it('prints a line', () => {
    const print = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    liveDeps().log('hello');
    expect(print).toHaveBeenCalledWith('hello');
    print.mockRestore();
  });
});
