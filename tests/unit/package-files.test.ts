import { describe, it, expect, beforeEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { USAGE, defaultIo, main, missingFiles, namedFiles, type Io } from '../../scripts/package-files.ts';

vi.mock('node:fs', () => ({ readFileSync: vi.fn(() => 'text'), existsSync: vi.fn(), realpathSync: vi.fn() }));

/**
 * A library's release refuses a tarball that lacks a file its package.json names (shyden-labs/repo-template#405):
 * `npm pack` runs only the package's own lifecycle scripts, so a library with no `prepack` packs no build
 * (docs.npmjs.com/cli/using-npm/scripts, "prepack: Runs BEFORE a tarball is packed"). The fields are those Node
 * and npm load a package through: `main` (Node's "Modules: Packages", with its folder and extension lookups),
 * `exports` (exact paths, or `*` patterns that must match a file) and `bin` (npm links the named file).
 */

describe('namedFiles', () => {
  it('reads main', () => {
    expect(namedFiles({ main: './dist/index.js' })).toEqual([{ field: 'main', path: 'dist/index.js' }]);
  });

  it('reads bin as one path, under the field name', () => {
    expect(namedFiles({ bin: 'dist/cli.js' })).toEqual([{ field: 'bin', path: 'dist/cli.js' }]);
  });

  it('reads each bin command', () => {
    expect(namedFiles({ bin: { one: './dist/one.js', two: 'dist/two.js' } })).toEqual([
      { field: 'bin.one', path: 'dist/one.js' },
      { field: 'bin.two', path: 'dist/two.js' },
    ]);
  });

  it('reads exports as one path', () => {
    expect(namedFiles({ exports: './dist/index.js' })).toEqual([{ field: 'exports', path: 'dist/index.js' }]);
  });

  it('reads every subpath and condition of exports, skipping null and taking each array member', () => {
    expect(
      namedFiles({
        exports: {
          '.': { types: './dist/index.d.ts', import: './dist/index.js' },
          './cli': ['./dist/cli.js'],
          './private/*': null,
        },
      }),
    ).toEqual([
      { field: 'exports["."].types', path: 'dist/index.d.ts' },
      { field: 'exports["."].import', path: 'dist/index.js' },
      { field: 'exports["./cli"][0]', path: 'dist/cli.js' },
    ]);
  });

  it('names nothing for a package without the fields', () => {
    expect(namedFiles({ name: 'x', version: '1.0.0' })).toEqual([]);
  });

  it('skips a bin command whose path is not a string', () => {
    expect(namedFiles({ bin: { broken: 3, tool: 'cli.js' } })).toEqual([{ field: 'bin.tool', path: 'cli.js' }]);
  });

  it('ignores a field of another type', () => {
    expect(namedFiles({ main: 3, bin: true, exports: 4 })).toEqual([]);
  });
});

describe('missingFiles', () => {
  const tarball = ['package/package.json', 'package/dist/index.js', 'package/lib/index.js', 'package/dist/a/x.js'];

  it('finds a named file in the tarball, under its package/ folder', () => {
    expect(missingFiles({ main: 'dist/index.js', bin: 'dist/index.js' }, tarball)).toEqual([]);
  });

  it('names each file the tarball lacks, with its field', () => {
    expect(missingFiles({ main: 'dist/gone.js', bin: { tool: 'dist/cli.js' } }, tarball)).toEqual([
      { field: 'main', path: 'dist/gone.js' },
      { field: 'bin.tool', path: 'dist/cli.js' },
    ]);
  });

  it("resolves main as Node does: the file, with .js, .json or .node added, or the folder's index", () => {
    expect(missingFiles({ main: 'dist/index' }, tarball)).toEqual([]);
    expect(missingFiles({ main: 'lib' }, tarball)).toEqual([]);
    expect(missingFiles({ main: 'lib/' }, tarball)).toEqual([]);
    expect(missingFiles({ main: 'src' }, tarball)).toEqual([{ field: 'main', path: 'src' }]);
  });

  it('takes an exports path exactly, with no extension added', () => {
    expect(missingFiles({ exports: './dist/index' }, tarball)).toEqual([{ field: 'exports', path: 'dist/index' }]);
  });

  it('passes an exports pattern only when a file matches it', () => {
    expect(missingFiles({ exports: { './*': './dist/*.js' } }, tarball)).toEqual([]);
    expect(missingFiles({ exports: { './*': './build/*.js' } }, tarball)).toEqual([{ field: 'exports["./*"]', path: 'build/*.js' }]);
  });

  it('lets a pattern star stand for a path with folders', () => {
    expect(missingFiles({ exports: { './a/*': './dist/a/*' } }, ['package/dist/a/b/c.js'])).toEqual([]);
  });
});

describe('main', () => {
  let files: Record<string, string>;
  let errors: string[];
  let logs: string[];
  let io: Io;
  beforeEach(() => {
    errors = [];
    logs = [];
    files = {
      'pkg.json': JSON.stringify({ main: 'dist/index.js', bin: { tool: 'dist/cli.js' } }),
      'list.txt': 'package/package.json\npackage/dist/index.js\n',
    };
    io = {
      read: (path) => {
        const text = files[path];
        if (text === undefined) throw new Error(`ENOENT: ${path}`);
        return text;
      },
      error: (text) => void errors.push(text),
      log: (text) => void logs.push(text),
    };
  });

  it('fails naming each missing file, its field and the fix', () => {
    expect(main(['pkg.json', 'list.txt'], io)).toBe(1);
    expect(errors).toEqual([
      '::error title=release-library::The tarball has no dist/cli.js, which package.json names in bin.tool. ' +
        'Build the package in a prepack script (docs.npmjs.com/cli/using-npm/scripts).',
    ]);
  });

  it('passes and says how many files it found when none is missing', () => {
    files['list.txt'] = 'package/package.json\npackage/dist/index.js\npackage/dist/cli.js\n';
    expect(main(['pkg.json', 'list.txt'], io)).toBe(0);
    expect(errors).toEqual([]);
    expect(logs).toEqual(['The tarball holds the 2 files package.json names']);
  });

  // Node's "Modules: Packages": with no main and no exports, `require('pkg')` loads index.js.
  it("checks Node's default index.js when package.json names no file", () => {
    files['pkg.json'] = JSON.stringify({ name: 'x' });
    expect(main(['pkg.json', 'list.txt'], io)).toBe(1);
    expect(errors).toEqual([
      '::error title=release-library::The tarball has no index.js, which package.json names in main (default). ' +
        'Build the package in a prepack script (docs.npmjs.com/cli/using-npm/scripts).',
    ]);
  });

  it('prints the usage for a wrong number of arguments', () => {
    expect(main(['pkg.json'], io)).toBe(2);
    expect(errors).toEqual([USAGE]);
  });
});

describe('defaultIo', () => {
  it('reads a file as UTF-8', () => {
    expect(defaultIo.read('pkg.json')).toBe('text');
    expect(readFileSync).toHaveBeenCalledWith('pkg.json', 'utf8');
  });

  it('writes errors to stderr and the rest to stdout', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    defaultIo.error('bad');
    defaultIo.log('good');
    expect(error).toHaveBeenCalledWith('bad');
    expect(log).toHaveBeenCalledWith('good');
  });
});
