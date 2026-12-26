import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

/**
 * A curl that follows redirects follows only HTTPS ones (shyden-labs/repo-template#480): SonarCloud's
 * githubactions:S6506, "Not enforcing HTTPS here might allow for redirections to insecure websites",
 * fixed as Sonar suggests with `--proto '=https'`.
 */

const ROOTS = ['.github', 'scripts'];

/** Built bundles are generated code, not commands we run. */
const SKIPPED = new Set(['node_modules', 'dist']);

function filesUnder(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    if (SKIPPED.has(name)) return [];
    const path = join(dir, name);
    return statSync(path).isDirectory() ? filesUnder(path) : [path];
  });
}

/** Each command line, its backslash continuations joined and its shell comments left out. */
function commands(text: string): string[] {
  return text
    .replace(/\\\n/g, ' ')
    .split('\n')
    .filter((line) => !line.trim().startsWith('#'));
}

/** Each curl command that follows redirects without refusing every protocol but HTTPS. */
function insecureRedirects(text: string): string[] {
  return commands(text)
    .filter((line) => /\bcurl\b/.test(line))
    .filter((line) => /(^|\s)(--location|-L)(\s|$)/.test(line))
    .filter((line) => !line.includes("--proto '=https'"))
    .map((line) => line.trim());
}

const files = ROOTS.flatMap(filesUnder).filter((f) => /\bcurl\b/.test(readFileSync(f, 'utf8')));

describe('every curl that follows redirects follows only HTTPS ones', () => {
  it('finds curl in the files it scans', () => {
    expect(files).toContain('.github/actions/fetch-node/fetch-node.sh');
  });

  for (const file of files) {
    it(`${file} has no curl --location without --proto '=https'`, () => {
      expect(insecureRedirects(readFileSync(file, 'utf8'))).toEqual([]);
    });
  }

  it('flags a curl that follows redirects over any protocol, its continuation lines joined', () => {
    expect(insecureRedirects('curl --fail --location \\\n  --output a https://example.test/a')).toHaveLength(1);
  });

  it('flags the short form -L', () => {
    expect(insecureRedirects('curl -L https://example.test/a')).toHaveLength(1);
  });

  it('passes a curl that refuses every protocol but HTTPS', () => {
    expect(insecureRedirects("curl --proto '=https' --location https://example.test/a")).toEqual([]);
  });

  it('passes a curl that does not follow redirects', () => {
    expect(insecureRedirects('curl --fail https://example.test/a')).toEqual([]);
  });

  it('ignores a comment naming curl --location', () => {
    expect(insecureRedirects('# curl --location https://example.test/a')).toEqual([]);
  });
});
