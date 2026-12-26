import { readFileSync, readdirSync } from 'node:fs';
import { matchesGlob } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

/**
 * Dependabot reads only the folders its entry lists, so a stand-in project that locks its own Playwright and is not
 * listed stays on the old version for good (shyden-labs/repo-template#434).
 */
interface Config {
  updates: { 'package-ecosystem': string; directories?: string[] }[];
}
const FIXTURES = 'tests/fixtures/ci';
const config = parse(readFileSync('.github/dependabot.yml', 'utf8')) as Config;
const listed = config.updates.filter((update) => update['package-ecosystem'] === 'npm').flatMap((update) => update.directories ?? []);
const withPlaywright = readdirSync(FIXTURES, { recursive: true, encoding: 'utf8' })
  .filter((file) => file.endsWith('package.json') && !file.includes('node_modules'))
  .filter((file) => readFileSync(`${FIXTURES}/${file}`, 'utf8').includes('"@playwright/test"'))
  .map((file) => `/${FIXTURES}/${file.replace(/\/package\.json$/, '')}`);

describe('the stand-in projects that lock Playwright', () => {
  it('are the two visual ones and the two browsers ones', () => {
    expect(withPlaywright.sort()).toEqual([
      `/${FIXTURES}/browsers-config-named`,
      `/${FIXTURES}/browsers-pass`,
      `/${FIXTURES}/visual-fail`,
      `/${FIXTURES}/visual-pass`,
    ]);
  });

  it.each(withPlaywright)('%s is in a folder Dependabot updates', (folder) => {
    expect(listed.filter((pattern) => matchesGlob(folder, pattern))).toHaveLength(1);
  });
});
