import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

/**
 * Dependabot prefixes its pull request titles by itself only when it detects a convention in the repository's recent
 * commits, so a new project built on the template gets bare "Bump ..." titles that fail `checks / pr-title` and never
 * auto-merge. Every entry names the prefix (shyden-labs/repo-template#531, after shyden-labs/playwright-devices#184).
 */
interface Update {
  'package-ecosystem': string;
  'commit-message'?: { prefix?: string; include?: string };
}
const config = parse(readFileSync('.github/dependabot.yml', 'utf8')) as { updates: Update[] };

describe('every Dependabot entry', () => {
  it.each(config.updates.map((update) => [update['package-ecosystem'], update] as const))(
    '%s titles its pull requests chore(<scope>): ...',
    (_ecosystem, update) => {
      expect(update['commit-message']).toEqual({ prefix: 'chore', include: 'scope' });
    },
  );
});
