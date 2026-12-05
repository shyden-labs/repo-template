import { describe, it, expect, vi, beforeEach } from 'vitest';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { withoutPinnedShas, withoutYamlComments, withoutYamlQuotes } from './source-text.ts';
import { jobsOf } from './workflow-honesty.ts';
import { judge, main, realDeps, type Deps } from '../../scripts/develop-history.ts';

/**
 * develop takes squashed tickets, and one kind of merge commit alone: main merged back in, so a
 * security fix released from main returns to develop (shyden-labs/repo-template#236 AC2; Shyden
 * 2026-11-29, global CLAUDE.md "One release process, every project"). Each commit a push brings to
 * develop is judged: a merge commit passes only with two parents, the second on main. git is stood
 * in: a unit test starts no process.
 */

vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }));
vi.mock('../../scripts/tools.ts', () => ({ toolPath: (name: string) => `/fixed/${name}` }));
const exec = vi.mocked(execFileSync);

beforeEach(() => {
  exec.mockReset();
});

const [A, B, C, D, M] = ['a', 'b', 'c', 'd', 'm'].map((x) => x.repeat(40)) as [string, string, string, string, string];
const ZERO = '0'.repeat(40);

describe('judge', () => {
  it('passes squashed commits, which have one parent', () => {
    expect(judge([[A, B]], () => false)).toEqual([]);
  });

  it('passes a merge commit whose second parent is on main', () => {
    expect(judge([[A, B, M]], (sha) => sha === M)).toEqual([]);
  });

  it('names a merge commit whose second parent is not on main', () => {
    expect(judge([[A, B, C]], () => false)).toEqual([
      `${A.slice(0, 7)} merges ${C.slice(0, 7)}, which main does not hold: develop takes a merge from main alone`,
    ]);
  });

  it('names a merge of more than two parents', () => {
    expect(judge([[A, B, M, D]], () => true)).toEqual([`${A.slice(0, 7)} has 3 parents: develop takes a merge from main alone`]);
  });
});

function deps({ list = `${A} ${B}\n`, onMain = [] as string[] } = {}) {
  const calls: string[][] = [];
  const lines: string[] = [];
  const d: Deps = {
    git: (args) => {
      calls.push(args);
      return list;
    },
    onMain: (sha) => {
      calls.push(['on-main', sha]);
      return onMain.includes(sha);
    },
    log: (line) => lines.push(line),
  };
  return { d, calls, lines };
}

describe('main', () => {
  it('judges each commit the push brought, and passes squashed ones', () => {
    const { d, calls, lines } = deps();
    expect(main([B, A], d)).toBe(0);
    expect(calls).toEqual([['rev-list', '--parents', `${B}..${A}`]]);
    expect(lines).toEqual(['Commits judged on develop: 1. None is a merge from anywhere but main.']);
  });

  it("judges only the pushed commit when there is no earlier one, as on a branch's first push", () => {
    const { d, calls } = deps();
    expect(main([ZERO, A], d)).toBe(0);
    expect(calls).toEqual([['rev-list', '--parents', '-1', A]]);
  });

  it('fails naming each wrong merge', () => {
    const { d, lines } = deps({ list: `${A} ${B} ${C}\n${B} ${D} ${M}\n`, onMain: [M] });
    expect(main([D, A], d)).toBe(1);
    expect(lines).toEqual([
      `::error title=develop took a merge from outside main::${A.slice(0, 7)} merges ${C.slice(0, 7)}, which main does not hold: develop takes a merge from main alone`,
    ]);
  });

  it.each([[[]], [[A]], [[A, B, C]]])('refuses the arguments %j', (args) => {
    const { d, lines } = deps();
    expect(main(args, d)).toBe(1);
    expect(lines).toEqual(['::error title=Usage::node scripts/develop-history.ts <before sha> <after sha>']);
  });
});

describe('realDeps', () => {
  const OPTIONS = { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] };

  it('runs git by its fixed path', () => {
    exec.mockReturnValue('out');
    expect(realDeps().git(['rev-list', 'x'])).toBe('out');
    expect(exec).toHaveBeenCalledWith('/fixed/git', ['rev-list', 'x'], OPTIONS);
  });

  it('reads a commit as on main when origin/main holds it', () => {
    exec.mockReturnValue('');
    expect(realDeps().onMain(M)).toBe(true);
    expect(exec).toHaveBeenCalledWith('/fixed/git', ['merge-base', '--is-ancestor', M, 'origin/main'], OPTIONS);
  });

  it('reads a commit as not on main from git exiting 1', () => {
    exec.mockImplementation(() => {
      throw Object.assign(new Error('Command failed'), { status: 1 });
    });
    expect(realDeps().onMain(C)).toBe(false);
  });

  it('lets any other git failure through', () => {
    exec.mockImplementation(() => {
      throw Object.assign(new Error('fatal: bad object'), { status: 128 });
    });
    expect(() => realDeps().onMain(C)).toThrow('fatal: bad object');
  });

  it('prints a line', () => {
    const print = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    realDeps().log('hello');
    expect(print).toHaveBeenCalledWith('hello');
    print.mockRestore();
  });
});

describe('ci.yml', () => {
  const ci = withoutYamlQuotes(withoutYamlComments(withoutPinnedShas(readFileSync('.github/workflows/ci.yml', 'utf8'))));

  it('judges the commits every push to develop brings, in build-and-test, reading the whole history', () => {
    const job = jobsOf(ci)['build-and-test'] ?? '';
    expect(job).toContain(
      withoutYamlQuotes(
        [
          '      - name: Refuse a merge from anywhere but main',
          "        if: ${{ github.event_name == 'push' }}",
          '        env:',
          '          BEFORE: ${{ github.event.before }}',
          '          AFTER: ${{ github.sha }}',
          '        run: node scripts/develop-history.ts "$BEFORE" "$AFTER"',
        ].join('\n'),
      ),
    );
    expect(job).toContain(['      - uses: actions/checkout@<sha>', '        with:', '          fetch-depth: 0'].join('\n'));
  });
});
