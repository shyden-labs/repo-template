import { describe, it, expect, vi, beforeEach } from 'vitest';
import { execFileSync } from 'node:child_process';
import { statSync, type Stats } from 'node:fs';
import { USAGE, defaultIo, main, publishArgs, type Io } from '../../scripts/release-publish.ts';

/**
 * The pre-release publish (shyden-labs/repo-template#313; design, Releases step 3): a web project's tag entry
 * workflow runs `gh release create <tag> --verify-tag --prerelease --generate-notes <asset>`, which drafts,
 * uploads the build, then publishes. The self-test runs it with --dry-run, since no pull-request run may write.
 */
vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }));
vi.mock('node:fs', () => ({ statSync: vi.fn(), existsSync: vi.fn(), realpathSync: vi.fn() }));
vi.mock('../../scripts/tools.ts', () => ({ toolPath: (name: string) => `/fixed/${name}` }));

const ASSET = 'build/ci-fixture-pass-0.0.0.tgz';
const COMMAND = ['release', 'create', 'v0.4.1', '--verify-tag', '--prerelease', '--generate-notes', ASSET];

describe('publishArgs', () => {
  it('is the design command, in its order', () => {
    expect(publishArgs('v0.4.1', ASSET)).toEqual(COMMAND);
  });
});

describe('main', () => {
  let out: string[];
  let ran: string[][];
  let sizes: Record<string, number>;
  let io: Io;
  beforeEach(() => {
    out = [];
    ran = [];
    sizes = { [ASSET]: 1024 };
    io = { run: (args) => void ran.push(args), say: (line) => void out.push(line), size: (path) => sizes[path] };
  });

  it('publishes the pre-release, saying so', () => {
    expect(main(['v0.4.1', ASSET], io)).toBe(0);
    expect(ran).toEqual([COMMAND]);
    expect(out).toEqual(['published the pre-release v0.4.1']);
  });

  it('with --dry-run prints the command and runs nothing', () => {
    expect(main(['v0.4.1', ASSET, '--dry-run'], io)).toBe(0);
    expect(ran).toEqual([]);
    expect(out).toEqual([`would run: gh ${COMMAND.join(' ')}`]);
  });

  it('takes --dry-run before the tag too', () => {
    expect(main(['--dry-run', 'v0.4.1', ASSET], io)).toBe(0);
    expect(ran).toEqual([]);
  });

  it.each(['v1.2.3-rc.1', 'v1.2', '1.2.3', 'v01.2.3x'])('refuses the tag %s, naming it, and publishes nothing', (tag) => {
    expect(main([tag, ASSET], io)).toBe(1);
    expect(ran).toEqual([]);
    expect(out).toEqual([`::error title=release-publish::${tag} is not a release tag vX.Y.Z`]);
  });

  it('refuses an asset that is not there', () => {
    expect(main(['v0.4.1', 'build/missing.tgz'], io)).toBe(1);
    expect(ran).toEqual([]);
    expect(out).toEqual(['::error title=release-publish::no file at build/missing.tgz']);
  });

  it('refuses an empty asset', () => {
    sizes[ASSET] = 0;
    expect(main(['v0.4.1', ASSET], io)).toBe(1);
    expect(ran).toEqual([]);
    expect(out).toEqual([`::error title=release-publish::${ASSET} is empty`]);
  });

  it('names every refusal, not only the first', () => {
    expect(main(['v1.2', 'build/missing.tgz'], io)).toBe(1);
    expect(out).toHaveLength(2);
  });

  it.each([
    ['no arguments', []],
    ['no asset', ['v0.4.1']],
    ['a third argument', ['v0.4.1', ASSET, 'extra']],
    ['an unknown flag', ['v0.4.1', ASSET, '--draft']],
    ['--dry-run twice', ['v0.4.1', ASSET, '--dry-run', '--dry-run']],
  ])('refuses %s, naming the usage, and runs nothing', (_case, args) => {
    expect(() => main(args, io)).toThrow(USAGE);
    expect(ran).toEqual([]);
  });
});

describe('defaultIo', () => {
  const gh = vi.mocked(execFileSync);
  const stat = vi.mocked(statSync);
  beforeEach(() => {
    gh.mockReset();
    stat.mockReset();
  });

  it('runs gh from its fixed path, its output shown in the log', () => {
    defaultIo.run(COMMAND);
    expect(gh).toHaveBeenCalledWith('/fixed/gh', COMMAND, { stdio: 'inherit' });
  });

  it('reads the size of a file', () => {
    stat.mockReturnValue({ isFile: () => true, size: 1024 } as unknown as Stats);
    expect(defaultIo.size(ASSET)).toBe(1024);
    expect(stat).toHaveBeenCalledWith(ASSET, { throwIfNoEntry: false });
  });

  it('reads nothing for a path that is not there', () => {
    stat.mockReturnValue(undefined);
    expect(defaultIo.size(ASSET)).toBeUndefined();
  });

  it('reads nothing for a folder', () => {
    stat.mockReturnValue({ isFile: () => false, size: 4096 } as unknown as Stats);
    expect(defaultIo.size('build')).toBeUndefined();
  });

  it('writes each line to standard output', () => {
    const write = vi.spyOn(process.stdout, 'write').mockReturnValue(true);
    defaultIo.say('published the pre-release v0.4.1');
    expect(write).toHaveBeenCalledWith('published the pre-release v0.4.1\n');
    write.mockRestore();
  });
});
