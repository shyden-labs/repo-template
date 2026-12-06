/**
 * Whether the after-deploy smoke needs a browser (issue shyden-labs/repo-template#254, for
 * shyden-labs/shydesk#340): only a `ready` check opens one, so smoke.yml installs the browser only
 * then. The checks file is read through the smoke's own parser, so a file the smoke would refuse
 * fails here first, naming each problem.
 *
 *   SMOKE_CHECKS=<file> node scripts/smoke-needs-browser.ts
 *
 * Writes `browser=true` or `browser=false` to the step's output.
 */
import { appendFileSync, readFileSync } from 'node:fs';
import { runIfEntry } from './cli.ts';
import { needsBrowser, parsePlan } from './smoke.ts';

export interface Deps {
  readFile(file: string): string;
  output(name: string, value: string): void;
  log(line: string): void;
}

export const liveDeps = (): Deps => ({
  readFile: (file) => readFileSync(file, 'utf8'),
  output: (name, value) => {
    const file = process.env.GITHUB_OUTPUT;
    if (file === undefined || file === '') throw new Error('GITHUB_OUTPUT is not set, so the answer cannot reach the install step');
    appendFileSync(file, `${name}=${value}\n`);
  },
  log: (line) => {
    console.log(line);
  },
});

export function main(_args: string[], env: Record<string, string | undefined> = process.env, deps: Deps = liveDeps()): number {
  const file = env.SMOKE_CHECKS ?? 'smoke-checks.json';
  const plan = parsePlan(deps.readFile(file), file);
  if (Array.isArray(plan)) {
    for (const problem of plan) deps.log(`::error title=Smoke checks unreadable::${problem}`);
    return 1;
  }
  const browser = needsBrowser(plan);
  deps.output('browser', String(browser));
  deps.log(
    browser ? `${file} declares a ready check, so the browser is installed` : `${file} declares no ready check, so no browser is installed`,
  );
  return 0;
}

await runIfEntry(import.meta.url, main);
