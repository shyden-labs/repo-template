import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

/**
 * README's "Using it" steps (shyden-labs/repo-template#284): each step once, numbered in order, and
 * TEST's deploy key as Shyden ruled on 2026-12-06 (relayed from shyden-labs/shyden.co.uk#981).
 */
const readme = readFileSync('README.md', 'utf8');
const section = readme.slice(readme.indexOf('## Using it'));
const steps = section
  .split('\n')
  .filter((line) => /^\d+\. /.test(line))
  .map((line) => line.replaceAll(/\s+/g, ' '));

describe("README's setup steps", () => {
  it('numbers each step once, in order', () => {
    expect(steps.map((line) => Number(/^(\d+)\./.exec(line)?.[1]))).toEqual(steps.map((_line, i) => i + 1));
  });

  it('sets SonarCloud up in one step', () => {
    expect(steps.filter((line) => line.includes('docs/sonarcloud.md'))).toHaveLength(1);
  });

  it("states how TEST's deploy is keyed", () => {
    expect(steps.join(' ')).toContain(
      "TEST's deploy key: a separate TEST key when Shyden creates and stores it himself, since an agent may not create a key or type one into GitHub; otherwise TEST shares DEV's key, the non-prod account's token, and the project's ticket notes which (Shyden, 2026-12-06).",
    );
  });
});
