/**
 * Names the Playwright image the visual check runs in (shyden-labs/repo-template#333): the image of the
 * project's locked `@playwright/test` version, so the browsers in the image are the ones that version drives,
 * and Dependabot's bump of `@playwright/test` moves the image with it. Baselines are made and compared in the
 * same image (Playwright's visual comparison docs: run tests in the same environment the baselines were
 * generated in).
 *
 *   node scripts/playwright-image.ts <project folder>
 *
 * prints e.g. `mcr.microsoft.com/playwright:v1.65.2-noble`.
 */
import { readFileSync } from 'node:fs';
import { runIfEntry } from './cli.ts';

export const USAGE = 'usage: node scripts/playwright-image.ts <project folder>';

/** The image for a package-lock.json's text; refuses a lockfile that locks no plain @playwright/test release. */
export function imageFor(lockText: string): string {
  const lock = JSON.parse(lockText) as { packages?: Record<string, { version?: string }> };
  const version = lock.packages?.['node_modules/@playwright/test']?.version;
  if (version === undefined) throw new Error('no @playwright/test in package-lock.json; the visual check needs it');
  if (!/^\d+\.\d+\.\d+$/.test(version)) {
    throw new Error(`package-lock.json locks @playwright/test at ${JSON.stringify(version)}, which names no published image`);
  }
  return `mcr.microsoft.com/playwright:v${version}-noble`;
}

export function main(args: string[], say: (line: string) => void = (line) => void process.stdout.write(`${line}\n`)): number {
  const [folder] = args;
  if (args.length !== 1 || folder === undefined) throw new Error(USAGE);
  say(imageFor(readFileSync(`${folder}/package-lock.json`, 'utf8')));
  return 0;
}

await runIfEntry(import.meta.url, main);
