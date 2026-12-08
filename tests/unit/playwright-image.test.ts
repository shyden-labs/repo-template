import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { USAGE, imageFor, main } from '../../scripts/playwright-image.ts';

/**
 * The Playwright image the visual check runs in (shyden-labs/repo-template#333): the one whose version is the
 * project's locked `@playwright/test`, as Playwright's Docker docs require ("If the Playwright version in your
 * Docker image does not match the version in your project/tests, Playwright will be unable to locate browser
 * executables", playwright.dev/docs/docker), so Dependabot moves one pin and the image follows it.
 */
vi.mock('node:fs', () => ({ readFileSync: vi.fn() }));
const read = vi.mocked(readFileSync);

const lock = (packages: Record<string, { version?: string }>): string => JSON.stringify({ lockfileVersion: 3, packages });

describe('imageFor', () => {
  it("names the noble image of the locked @playwright/test's version", () => {
    expect(imageFor(lock({ '': {}, 'node_modules/@playwright/test': { version: '1.65.2' } }))).toBe(
      'mcr.microsoft.com/playwright:v1.65.2-noble',
    );
  });

  it('refuses a lockfile without @playwright/test, naming it', () => {
    expect(() => imageFor(lock({ '': {} }))).toThrow('no @playwright/test in package-lock.json');
  });

  it('refuses a version that is not a plain release, which no image is published for', () => {
    expect(() => imageFor(lock({ 'node_modules/@playwright/test': { version: '^1.65.2' } }))).toThrow(
      'package-lock.json locks @playwright/test at "^1.65.2"',
    );
  });

  it('refuses a lockfile with no packages map', () => {
    expect(() => imageFor('{"lockfileVersion":3}')).toThrow('no @playwright/test in package-lock.json');
  });
});

describe('main', () => {
  let out: string[];
  beforeEach(() => {
    out = [];
    read.mockReset();
  });
  const say = (line: string): void => void out.push(line);

  it("reads the folder's package-lock.json and prints the image", () => {
    read.mockReturnValueOnce(lock({ 'node_modules/@playwright/test': { version: '1.65.2' } }));
    expect(main(['tests/fixtures/ci/visual-pass'], say)).toBe(0);
    expect(read).toHaveBeenCalledWith('tests/fixtures/ci/visual-pass/package-lock.json', 'utf8');
    expect(out).toEqual(['mcr.microsoft.com/playwright:v1.65.2-noble']);
  });

  it('writes to stdout when no writer is given', () => {
    const write = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    read.mockReturnValueOnce(lock({ 'node_modules/@playwright/test': { version: '1.65.2' } }));
    expect(main(['.'])).toBe(0);
    expect(write).toHaveBeenCalledWith('mcr.microsoft.com/playwright:v1.65.2-noble\n');
    write.mockRestore();
  });

  it.each([
    ['no folder', []],
    ['two folders', ['a', 'b']],
  ])('refuses %s, naming the usage', (_case, args) => {
    expect(() => main(args, say)).toThrow(USAGE);
    expect(read).not.toHaveBeenCalled();
  });
});
