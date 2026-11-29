import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// Issue shyden-labs/repo-template#231: one page says how a ticket reaches production, the way Shyden ruled it on
// 2026-11-29, so every project copies the same process. The test pins the steps in order, by their lead words.
// Prettier rewraps prose, so lines are joined before matching.
const raw = readFileSync('docs/release-process.md', 'utf8');
const page = raw.replaceAll(/\s+/g, ' ');
const readme = readFileSync('README.md', 'utf8');

function steps(markdown: string): string[] {
  const section = markdown.split(/^## /m).find((part) => part.startsWith('Steps\n'));
  if (section === undefined) throw new Error('docs/release-process.md has no "## Steps" section');
  return [...section.matchAll(/^\d+\. \*\*([^*]+)\*\*/gm)].map((match) => (match[1] ?? '').replaceAll(/\s+/g, ' '));
}

describe('docs/release-process.md', () => {
  it('lists the steps from a ticket to production in order', () => {
    expect(steps(raw)).toEqual([
      'A ticket gets its own branch off develop.',
      'Its pull request is squash-merged into develop when every check is green.',
      'develop deploys to DEV.',
      'Shyden says when to release.',
      'The tag deploys to TEST.',
      'TEST is tested.',
      'A bad release is never promoted.',
      'Production waits for every check, then for Shyden.',
      'main moves to the live tag.',
      'Security fixes from Dependabot land on main first.',
      'A rollback redeploys the previous good tag.',
    ]);
  });

  it('says who acts at each approval: only the production deploy waits for a person', () => {
    expect(page).toContain('DEV and TEST deploy with no approval');
    expect(page).toContain('Only the production deploy waits for Shyden');
  });
});

describe('README.md', () => {
  it('links the release process near the top', () => {
    const top = readme.split(/^## /m)[0] ?? '';
    expect(top).toContain('[docs/release-process.md](docs/release-process.md)');
  });
});
