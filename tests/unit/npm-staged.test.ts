import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { USAGE, defaultIo, main, parseStaged, type Io } from '../../scripts/npm-staged.ts';

vi.mock('node:fs', () => ({ readFileSync: vi.fn(() => 'text'), existsSync: vi.fn(), realpathSync: vi.fn() }));

/**
 * release-library.yml's stage step reads the package npm staged from `npm stage publish`'s output
 * (shyden-labs/repo-template#504). npm 11.21 prints `+ <name>@<version> (staged with id <uuid>)`; older releases and
 * --dry-run print `+ <name>@<version> (staged)`. v0.6.0's release ended red because only the second form was read
 * (run 52298472546). The stable part is the `+ <name>@<version>` line and the word "staged".
 */

const ID = 'c7eb0d25-fd10-4c3d-9c10-6478b230670d';

describe('parseStaged', () => {
  it("reads npm 11.21's line, with the staged id", () => {
    expect(parseStaged(`npm notice Publishing\n+ @shyden-labs/eslint-config@0.6.0 (staged with id ${ID})\n`)).toEqual({
      pkg: '@shyden-labs/eslint-config@0.6.0',
      id: ID,
    });
  });

  it('reads the line with no id', () => {
    expect(parseStaged('+ @shyden-labs/ci-fixture-library@0.0.0 (staged)')).toEqual({
      pkg: '@shyden-labs/ci-fixture-library@0.0.0',
      id: '',
    });
  });

  it('reads a line ending in a Windows line break', () => {
    expect(parseStaged('+ a@1.0.0 (staged)\r\n')).toEqual({ pkg: 'a@1.0.0', id: '' });
  });

  it('finds nothing in output with no staged line', () => {
    expect(parseStaged('npm notice Publishing to https://registry.npmjs.org/\n+ a@1.0.0\n')).toBeNull();
  });

  it('finds nothing in a line that only mentions staging', () => {
    expect(parseStaged('npm notice the package was not staged (staged)')).toBeNull();
  });

  it('finds nothing in an empty output', () => {
    expect(parseStaged('')).toBeNull();
  });
});

function io(text: string): Io & { errors: string[]; logs: string[] } {
  const errors: string[] = [];
  const logs: string[] = [];
  return {
    read: () => text,
    error: (t) => errors.push(t),
    log: (t) => logs.push(t),
    errors,
    logs,
  };
}

describe('main', () => {
  it('prints the GITHUB_OUTPUT lines for a staged package with an id', () => {
    const fake = io(`+ a@1.0.0 (staged with id ${ID})`);
    expect(main(['out.txt'], fake)).toBe(0);
    expect(fake.logs).toEqual(['staged=a@1.0.0', `staged-id=${ID}`]);
  });

  it('prints an empty id line when npm gave none', () => {
    const fake = io('+ a@1.0.0 (staged)');
    expect(main(['out.txt'], fake)).toBe(0);
    expect(fake.logs).toEqual(['staged=a@1.0.0', 'staged-id=']);
  });

  it('fails by name when npm named no staged package', () => {
    const fake = io('npm notice nothing');
    expect(main(['out.txt'], fake)).toBe(1);
    expect(fake.errors).toEqual(['::error title=release-library::npm named no staged package']);
    expect(fake.logs).toEqual([]);
  });

  it('prints the usage with no file named', () => {
    const fake = io('');
    expect(main([], fake)).toBe(2);
    expect(fake.errors).toEqual([USAGE]);
  });
});

describe('defaultIo', () => {
  it('reads the file as UTF-8', () => {
    vi.mocked(readFileSync).mockReturnValueOnce('read');
    expect(defaultIo.read('out.txt')).toBe('read');
    expect(readFileSync).toHaveBeenCalledWith('out.txt', 'utf8');
  });

  it('writes errors to stderr and lines to stdout', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    defaultIo.error('e');
    defaultIo.log('l');
    expect(error).toHaveBeenCalledWith('e');
    expect(log).toHaveBeenCalledWith('l');
    error.mockRestore();
    log.mockRestore();
  });
});
