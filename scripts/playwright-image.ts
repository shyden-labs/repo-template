/**
 * Checks the Playwright image the visual check runs in (shyden-labs/repo-template#333), and the TEST and preview
 * suites too (shyden-labs/repo-template#456). Each workflow names one literal image pinned by digest, as
 * gh-actions-lock asks ("Use a literal image pinned by digest"), and its version must be the project's locked
 * `@playwright/test`, or Playwright cannot find the image's browsers (Playwright's Docker docs). Its first step runs:
 *
 *   node scripts/playwright-image.ts <project folder> <image>
 *
 * which fails naming the image to move to when Dependabot has moved @playwright/test on, so that pull request
 * stays red until a session moves the image (tag and digest) with it.
 */
import { readFileSync } from 'node:fs';
import { runIfEntry } from './cli.ts';

export const USAGE = 'usage: node scripts/playwright-image.ts <project folder> <image>';

/** The locked @playwright/test version from a package-lock.json's text. */
export function lockedVersion(lockText: string): string {
  const lock = JSON.parse(lockText) as { packages?: Record<string, { version?: string }> };
  const version = lock.packages?.['node_modules/@playwright/test']?.version;
  if (version === undefined) throw new Error('no @playwright/test in package-lock.json; the Playwright image must match it');
  if (!/^\d+\.\d+\.\d+$/.test(version)) {
    throw new Error(`package-lock.json locks @playwright/test at ${JSON.stringify(version)}, which names no published image`);
  }
  return version;
}

/** What is wrong with the image for this locked version, or null when it is that version's image, pinned by digest. */
export function imageProblem(image: string, version: string): string | null {
  const wanted = `mcr.microsoft.com/playwright:v${version}-noble`;
  const [named, digest] = image.split('@');
  if (digest === undefined || !/^sha256:[0-9a-f]{64}$/.test(digest)) {
    return `the visual check runs ${image}, which is not pinned by digest: add @sha256:<digest>`;
  }
  if (named !== wanted) {
    return `the visual check runs ${image}, but @playwright/test is locked at ${version}: move the image to ${wanted}, pinned by its digest`;
  }
  return null;
}

export function main(args: string[], say: (line: string) => void = (line) => void process.stdout.write(`${line}\n`)): number {
  const [folder, image] = args;
  if (args.length !== 2 || folder === undefined || image === undefined) throw new Error(USAGE);
  const version = lockedVersion(readFileSync(`${folder}/package-lock.json`, 'utf8'));
  const problem = imageProblem(image, version);
  if (problem !== null) throw new Error(problem);
  say(`${image} is @playwright/test ${version}'s image, pinned by digest.`);
  return 0;
}

await runIfEntry(import.meta.url, main);
