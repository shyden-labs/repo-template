import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * Steps of docs/adopting.md that a project's switch stalls without, pinned by the facts they must state.
 */
const guide = readFileSync('docs/adopting.md', 'utf8');

describe('docs/adopting.md', () => {
  // shyden-labs/repo-template#384: since 2026-12-02 GitHub does not start a `pull_request_target` workflow in
  // a public repository unless an Actions event policy allows it, so an old required check on that trigger
  // never posts and the last develop-to-main move cannot merge.
  it('says what to do when an old required check runs on pull_request_target', () => {
    expect(guide).toContain('GitHub blocks `pull_request_target` by default in public repositories');
    expect(guide).toContain('changelog/2026-12-02-github-actions-will-block-pull-request-target');
    expect(guide).toContain("removes that check from `main`'s required checks before the move");
  });
});
