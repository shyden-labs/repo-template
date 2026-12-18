import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

/**
 * The README's player card loads from its own address, not through the old GitHub Pages
 * redirect (shyden-labs/repo-template#388; hands-on moved in shyden-labs/hands-on#244).
 */

const readme = readFileSync('README.md', 'utf8');

describe('README player card', () => {
  it('loads the card image from progress.shyden.co.uk and links there', () => {
    expect(readme).toContain("[![Shyden's coding progress](https://progress.shyden.co.uk/card.svg)](https://progress.shyden.co.uk)");
  });

  it('no longer names the redirecting github.io address', () => {
    expect(readme).not.toContain('shyden-labs.github.io/hands-on');
  });
});
