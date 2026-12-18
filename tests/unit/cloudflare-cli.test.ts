import { describe, it, expect } from 'vitest';
import { globSync, readFileSync } from 'node:fs';

/**
 * Cloudflare work uses `cf`, Cloudflare's CLI, and never goes back to Wrangler (Shyden's global rule of
 * 2026-12-17; shyden-labs/repo-template#359). A project copies what the template ships, so no shipped script,
 * workflow, config, test or doc names Wrangler. Dated specs and plans under docs/superpowers are history, and
 * stay as written.
 */

const WRANGLER = /wrangler/i;

const IGNORED = [
  'node_modules/**',
  'coverage/**',
  '.vite/**',
  '.git/**',
  '.claude/**',
  '.superpowers/**',
  'docs/superpowers/**',
  'HANDOVER.md',
  'package-lock.json',
  'tests/unit/cloudflare-cli.test.ts',
];

const FILES = globSync(['**/*.{ts,js,mjs,json,jsonc,toml,md}', '.github/**/*.{yml,md}'], { exclude: IGNORED }).sort();

describe('the Cloudflare CLI', () => {
  it('reads the workflows, scripts and workers a copy carries', () => {
    expect(FILES).toEqual(
      expect.arrayContaining(['.github/workflows/deploy-test.yml', 'scripts/preview.ts', 'workers/front-door/front-door.ts']),
    );
  });

  // cf build writes .cloudflare/; cf dev starts Miniflare, which caches workers.cloudflare.com/cf.json in
  // .wrangler/cache/ when the folder has no node_modules (measured, shyden-labs/repo-template#369). Miniflare names
  // that folder, not us, so ignoring it uses no Wrangler.
  it.each(['.cloudflare/', '.wrangler/'])('.gitignore keeps the local state folder %s out of git', (folder) => {
    expect(readFileSync('.gitignore', 'utf8').split('\n')).toContain(folder);
  });

  // One test per file (shyden-labs/repo-template#214).
  it.each(FILES)('%s names cf, never Wrangler', (file) => {
    const lines = readFileSync(file, 'utf8')
      .split('\n')
      .map((line, index) => `${index + 1}: ${line}`)
      .filter((line) => WRANGLER.test(line));
    expect(lines, 'lines naming Wrangler').toEqual([]);
  });
});
