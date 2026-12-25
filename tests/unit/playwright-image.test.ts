import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { USAGE, imageProblem, lockedVersion, main } from '../../scripts/playwright-image.ts';

/**
 * The Playwright image the visual check runs in (shyden-labs/repo-template#333) is one literal, pinned by digest
 * (gh-actions-lock's troubleshooting: "Use a literal image pinned by digest"), and its version must be the
 * project's locked `@playwright/test` (Playwright's Docker docs: "If the Playwright version in your Docker image
 * does not match the version in your project/tests, Playwright will be unable to locate browser executables").
 * So a Dependabot bump of @playwright/test fails here, naming the image to move to, until a session moves it.
 */
vi.mock('node:fs', () => ({ readFileSync: vi.fn(), existsSync: vi.fn(), realpathSync: vi.fn() }));
const read = vi.mocked(readFileSync);

const lock = (packages: Record<string, { version?: string }>): string => JSON.stringify({ lockfileVersion: 3, packages });
const DIGEST = `sha256:${'d2'.repeat(32)}`;
const IMAGE = `mcr.microsoft.com/playwright:v1.65.2-noble@${DIGEST}`;

describe('lockedVersion', () => {
  it("reads the locked @playwright/test's version", () => {
    expect(lockedVersion(lock({ '': {}, 'node_modules/@playwright/test': { version: '1.65.2' } }))).toBe('1.65.2');
  });

  it('refuses a lockfile without @playwright/test, naming it and what needs it', () => {
    // The visual check and the TEST and preview suites (shyden-labs/repo-template#456) both run in the image.
    expect(() => lockedVersion(lock({ '': {} }))).toThrow('no @playwright/test in package-lock.json; the Playwright image must match it');
  });

  it('refuses a lockfile with no packages map', () => {
    expect(() => lockedVersion('{"lockfileVersion":3}')).toThrow('no @playwright/test in package-lock.json');
  });

  it('refuses a version that is not a plain release, which no image is published for', () => {
    expect(() => lockedVersion(lock({ 'node_modules/@playwright/test': { version: '^1.65.2' } }))).toThrow(
      'package-lock.json locks @playwright/test at "^1.65.2"',
    );
  });
});

describe('imageProblem', () => {
  it('accepts the noble image of the locked version, pinned by digest', () => {
    expect(imageProblem(IMAGE, '1.65.2')).toBeNull();
  });

  it('names the image to move to when the locked version has moved on', () => {
    expect(imageProblem(IMAGE, '1.66.0')).toBe(
      `the visual check runs ${IMAGE}, but @playwright/test is locked at 1.66.0: move the image to mcr.microsoft.com/playwright:v1.66.0-noble, pinned by its digest`,
    );
  });

  it('refuses an image pinned by tag alone', () => {
    expect(imageProblem('mcr.microsoft.com/playwright:v1.65.2-noble', '1.65.2')).toBe(
      'the visual check runs mcr.microsoft.com/playwright:v1.65.2-noble, which is not pinned by digest: add @sha256:<digest>',
    );
  });
});

describe('main', () => {
  let out: string[];
  beforeEach(() => {
    out = [];
    read.mockReset();
  });
  const say = (line: string): void => void out.push(line);

  it("reads the folder's package-lock.json and confirms the image", () => {
    read.mockReturnValueOnce(lock({ 'node_modules/@playwright/test': { version: '1.65.2' } }));
    expect(main(['tests/fixtures/ci/visual-pass', IMAGE], say)).toBe(0);
    expect(read).toHaveBeenCalledWith('tests/fixtures/ci/visual-pass/package-lock.json', 'utf8');
    expect(out).toEqual([`${IMAGE} is @playwright/test 1.65.2's image, pinned by digest.`]);
  });

  it('fails naming the problem when the image does not fit the lock', () => {
    read.mockReturnValueOnce(lock({ 'node_modules/@playwright/test': { version: '1.66.0' } }));
    expect(() => main(['.', IMAGE], say)).toThrow('move the image to mcr.microsoft.com/playwright:v1.66.0-noble');
  });

  it('writes to stdout when no writer is given', () => {
    const write = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    read.mockReturnValueOnce(lock({ 'node_modules/@playwright/test': { version: '1.65.2' } }));
    expect(main(['.', IMAGE])).toBe(0);
    expect(write).toHaveBeenCalledWith(`${IMAGE} is @playwright/test 1.65.2's image, pinned by digest.\n`);
    write.mockRestore();
  });

  it.each([
    ['nothing', []],
    ['a folder alone', ['.']],
    ['three arguments', ['.', IMAGE, 'x']],
  ])('refuses %s, naming the usage', (_case, args) => {
    expect(() => main(args, say)).toThrow(USAGE);
    expect(read).not.toHaveBeenCalled();
  });
});
