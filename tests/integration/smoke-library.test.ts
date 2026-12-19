import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { problems } from '../../scripts/smoke-library.ts';
import { toolPath } from '../../scripts/tools.ts';

/**
 * The smoke test's checks with the real npm and node, on packages packed here: one that works, and one broken in each
 * way npm would still publish (shyden-labs/repo-template#440).
 */
const NAME = '@shyden-labs/smoke-fixture';
const GOOD = {
  name: NAME,
  version: '1.0.0',
  type: 'module',
  exports: { '.': './index.js', './extra': './extra.js', './package.json': './package.json' },
  bin: { 'smoke-fixture': 'cli.js' },
};
let root = '';

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'smoke-library-test-'));
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

/** Packs the working package with `changes` to its package.json, leaving out the file `missing`; runs the checks. */
function check(changes: object, missing = ''): string[] {
  const source = join(root, 'source');
  const empty = join(root, 'empty');
  mkdirSync(source);
  mkdirSync(empty);
  writeFileSync(join(empty, 'package.json'), '{ "private": true }');
  const files = {
    'package.json': JSON.stringify({ ...GOOD, ...changes }),
    'index.js': 'export const one = 1;\n',
    'extra.js': 'export const two = 2;\n',
    'cli.js': "#!/usr/bin/env node\nprocess.exitCode = process.argv[2] === '--help' ? 0 : 2;\n",
  };
  for (const [file, text] of Object.entries(files)) if (file !== missing) writeFileSync(join(source, file), text);
  execFileSync(toolPath('npm'), ['pack', '--silent', '--pack-destination', root], { cwd: source });
  return problems(join(root, 'shyden-labs-smoke-fixture-1.0.0.tgz'), GOOD, empty);
}

describe('a packed library', () => {
  it('that works has no problem', () => {
    expect(check({})).toEqual([]);
  });

  it('made for another system does not install', () => {
    const found = check({ os: ['aix'] });
    expect(found).toHaveLength(1);
    expect(found[0]).toMatch(/does not install: [\s\S]*EBADPLATFORM/);
  });

  it('whose entry file was left out does not import', () => {
    const found = check({}, 'extra.js');
    expect(found).toHaveLength(1);
    expect(found[0]).toMatch(/^@shyden-labs\/smoke-fixture\/extra does not import: [\s\S]*ERR_MODULE_NOT_FOUND/);
  });

  it('whose command file was left out does not answer', () => {
    const found = check({}, 'cli.js');
    expect(found).toHaveLength(1);
    expect(found[0]).toMatch(/^smoke-fixture --help does not end with success/);
  });
});
