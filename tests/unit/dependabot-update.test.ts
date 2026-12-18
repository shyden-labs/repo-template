import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { execFileSync } from 'node:child_process';
import { USAGE, behindPulls, main } from '../../scripts/dependabot-update.ts';

/**
 * Bringing Dependabot's pull requests that are behind `main` up to date, as the project's App
 * (shyden-labs/repo-template#317; the CI design's Dependencies section: an update made by a CI job's own
 * token starts no checks, so a session runs `gh pr update-branch`).
 */
vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }));
vi.mock('../../scripts/tools.ts', () => ({ toolPath: (name: string) => `/fixed/${name}` }));
const gh = vi.mocked(execFileSync);

describe('behindPulls', () => {
  it('keeps only the pull requests GitHub reports as BEHIND, in number order', () => {
    expect(
      behindPulls([
        { number: 9, mergeStateStatus: 'BEHIND' },
        { number: 4, mergeStateStatus: 'CLEAN' },
        { number: 2, mergeStateStatus: 'BEHIND' },
        { number: 7, mergeStateStatus: 'BLOCKED' },
      ]),
    ).toEqual([2, 9]);
  });

  it('finds none in an empty list', () => {
    expect(behindPulls([])).toEqual([]);
  });
});

describe('main', () => {
  let out: string[];
  beforeEach(() => {
    out = [];
    gh.mockReset();
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });
  const say = (line: string): void => void out.push(line);

  it.each([
    ['no arguments', []],
    ['a repository without its owner', ['demo']],
    ['two repositories', ['shyden-labs/a', 'shyden-labs/b']],
  ])('refuses %s, naming the usage, and calls nothing', (_case, args) => {
    expect(() => main(args, say)).toThrow(USAGE);
    expect(gh).not.toHaveBeenCalled();
  });

  it("lists Dependabot's open pull requests and updates each one that is behind", () => {
    gh.mockReturnValueOnce(
      JSON.stringify([
        { number: 12, mergeStateStatus: 'BEHIND' },
        { number: 13, mergeStateStatus: 'CLEAN' },
      ]),
    );
    gh.mockReturnValueOnce('');
    expect(main(['shyden-labs/demo'], say)).toBe(0);
    expect(gh.mock.calls.map(([tool, args]) => [tool, args])).toEqual([
      [
        '/fixed/gh',
        ['pr', 'list', '-R', 'shyden-labs/demo', '--author', 'app/dependabot', '--state', 'open', '--json', 'number,mergeStateStatus'],
      ],
      ['/fixed/gh', ['pr', 'update-branch', '12', '-R', 'shyden-labs/demo']],
    ]);
    expect(out).toEqual(['shyden-labs/demo#12: brought up to date with its base; its checks start again.']);
  });

  it('says so, and updates nothing, when no pull request is behind', () => {
    gh.mockReturnValueOnce(JSON.stringify([{ number: 13, mergeStateStatus: 'CLEAN' }]));
    expect(main(['shyden-labs/demo'], say)).toBe(0);
    expect(gh).toHaveBeenCalledTimes(1);
    expect(out).toEqual(["shyden-labs/demo: none of Dependabot's open pull requests is behind its base."]);
  });

  it('writes to stdout when no writer is given', () => {
    const write = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    gh.mockReturnValueOnce('[]');
    expect(main(['shyden-labs/demo'])).toBe(0);
    expect(write).toHaveBeenCalledWith("shyden-labs/demo: none of Dependabot's open pull requests is behind its base.\n");
  });

  it("lets gh's own failure through, so the run fails naming it", () => {
    gh.mockImplementationOnce(() => {
      throw new Error('gh: HTTP 403');
    });
    expect(() => main(['shyden-labs/demo'], say)).toThrow('gh: HTTP 403');
  });
});
