import { execFileSync } from 'node:child_process';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { USAGE, main } from '../../scripts/package-changed.ts';

/**
 * A release publishes the lint package only when it changed since the release before it
 * (shyden-labs/repo-template#391; Lerna's fixed mode). Git is stood in here, and real in the integration suite.
 */
vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }));
vi.mock('../../scripts/tools.ts', () => ({ toolPath: (name: string) => `/fixed/${name}` }));
const git = vi.mocked(execFileSync);

describe('package-changed', () => {
  let out: string[];
  const say = (line: string): void => {
    out.push(line);
  };
  beforeEach(() => {
    out = [];
    git.mockReset();
  });

  it('compares the folder with the newest release tag before this one', () => {
    git.mockReturnValueOnce('v0.5.0\n').mockReturnValueOnce('packages/eslint-config/index.js\n');
    expect(main(['packages/eslint-config', 'v0.6.0'], say)).toBe(0);
    expect(git.mock.calls.map(([, args]) => args)).toEqual([
      ['describe', '--tags', '--abbrev=0', '--match', 'v[0-9]*', 'v0.6.0^'],
      ['diff', '--name-only', 'v0.5.0', 'v0.6.0', '--', 'packages/eslint-config'],
    ]);
    expect(out).toEqual(['changed=true']);
  });

  it('says so when nothing in the folder changed', () => {
    git.mockReturnValueOnce('v0.5.0\n').mockReturnValueOnce('\n');
    expect(main(['packages/eslint-config', 'v0.6.0'], say)).toBe(0);
    expect(out).toEqual(['changed=false']);
  });

  it('prints one line for $GITHUB_OUTPUT when no other writer is given', () => {
    const stdout = vi.spyOn(process.stdout, 'write').mockReturnValue(true);
    git.mockReturnValueOnce('v0.5.0\n').mockReturnValueOnce('');
    main(['packages/eslint-config', 'v0.6.0']);
    expect(stdout.mock.calls).toEqual([['changed=false\n']]);
    stdout.mockRestore();
  });

  it.each([
    ['no folder', ['v0.6.0']],
    ['a tag that is not a release', ['packages/eslint-config', 'latest']],
    ['a third argument', ['packages/eslint-config', 'v0.6.0', 'v0.5.0']],
  ])('refuses %s, and asks git nothing', (_case, args) => {
    expect(() => main(args, say)).toThrow(USAGE);
    expect(git).not.toHaveBeenCalled();
  });
});
