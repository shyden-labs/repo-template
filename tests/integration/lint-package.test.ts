import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

/** The lint package's release, with real git and real npm (shyden-labs/repo-template#391). */
describe('package-changed.ts on a real history', () => {
  const script = resolve('scripts/package-changed.ts');
  let work: string;
  const git = (...args: string[]): void =>
    void execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd: work });
  const release = (tag: string, file: string): void => {
    mkdirSync(join(work, 'packages/eslint-config'), { recursive: true });
    writeFileSync(join(work, file), tag);
    git('add', '-A');
    git('commit', '-qm', tag);
    git('tag', tag);
  };
  const changed = (tag: string): string =>
    execFileSync('node', [script, 'packages/eslint-config', tag], { cwd: work, encoding: 'utf8' }).trim();

  beforeEach(() => {
    work = mkdtempSync(join(tmpdir(), 'lint-package-'));
    git('init', '-q');
  });
  afterEach(() => {
    rmSync(work, { recursive: true, force: true });
  });

  it('tells a first package, an unchanged one and a changed one apart', () => {
    release('v0.5.0', 'README.md');
    release('v0.6.0', 'packages/eslint-config/index.js');
    release('v0.7.0', 'README.md');
    release('v0.8.0', 'packages/eslint-config/index.js');
    expect(['v0.6.0', 'v0.7.0', 'v0.8.0'].map(changed)).toEqual(['changed=true', 'changed=false', 'changed=true']);
  });
});

describe('the packed package', () => {
  it('holds the settings, their types and the licence, and nothing else', () => {
    const [packed] = JSON.parse(
      execFileSync('npm', ['pack', '--dry-run', '--json'], { cwd: 'packages/eslint-config', encoding: 'utf8' }),
    ) as {
      files: { path: string }[];
    }[];
    expect(packed?.files.map(({ path }) => path).sort()).toEqual([
      'LICENSE',
      'index.d.ts',
      'index.js',
      'package.json',
      'prettier.d.ts',
      'prettier.js',
    ]);
  });
});
