import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { parse } from 'yaml';

/**
 * Every project copies this repository's dependabot.yml, and a template release reaches it as a github-actions
 * update (shyden-labs/repo-template#361). Our own releases wait for no cooldown, which is there for other
 * people's bad releases, and every workflow a project calls moves in one pull request
 * (shyden-labs/repo-template#413).
 */
interface Entry {
  'package-ecosystem': string;
  cooldown?: { exclude?: string[] };
  groups?: Record<string, { patterns?: string[]; 'exclude-patterns'?: string[] }>;
}
const { updates } = parse(readFileSync('.github/dependabot.yml', 'utf8')) as { updates: Entry[] };
const actions = updates.find((entry) => entry['package-ecosystem'] === 'github-actions');
const guide = readFileSync('docs/adopting.md', 'utf8');

describe("a template release in a project's Dependabot", () => {
  it('waits for no cooldown', () => {
    expect(actions?.cooldown?.exclude).toEqual(['shyden-labs/*']);
  });

  // Shyden, 2026-11-20: every project moves to the shared packages' latest version every time
  // (shyden-labs/repo-template#426).
  it('nor do our own npm packages', () => {
    const npm = updates.filter((entry) => entry['package-ecosystem'] === 'npm');
    expect(npm.length).toBeGreaterThan(0);
    for (const entry of npm) expect(entry.cooldown?.exclude).toEqual(['@shyden-labs/*']);
  });

  it('moves every call in one group of its own', () => {
    expect(actions?.groups?.['repo-template']?.patterns).toEqual(['shyden-labs/repo-template*']);
    expect(actions?.groups?.['patch-updates']?.['exclude-patterns']).toContain('shyden-labs/repo-template*');
  });

  it('is explained in the guide', () => {
    expect(guide).toContain('`cooldown.exclude`');
  });
});

describe('packages with install scripts (shyden-labs/repo-template#410)', () => {
  it('the guide says to settle each one under allowScripts', () => {
    expect(guide).toContain('`allowScripts`');
    expect(guide).toContain('npm install-scripts ls');
    expect(guide).toContain('npm install-scripts deny');
  });
});
