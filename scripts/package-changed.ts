/**
 * Says whether a folder changed since the release before this one, as a GitHub Actions output line
 * (`changed=true` or `changed=false`). `release-template.yml` asks it before it publishes the lint package
 * (shyden-labs/repo-template#391): a package goes to npm only when it changed, with the template's version.
 *
 *   node scripts/package-changed.ts packages/eslint-config v0.6.0
 */
import { execFileSync } from 'node:child_process';
import { runIfEntry } from './cli.ts';
import { toolPath } from './tools.ts';

export const USAGE = 'usage: node scripts/package-changed.ts <folder> <vX.Y.Z tag>';

const RELEASE_TAG = /^v\d+\.\d+\.\d+$/;

function git(...args: string[]): string {
  return execFileSync(toolPath('git'), args, { encoding: 'utf8' }).trim();
}

export function main(args: string[], write: (line: string) => void = (line) => void process.stdout.write(`${line}\n`)): number {
  const [folder, tag, ...rest] = args;
  if (folder === undefined || tag === undefined || rest.length > 0 || !RELEASE_TAG.test(tag)) throw new Error(USAGE);
  const previous = git('describe', '--tags', '--abbrev=0', '--match', 'v[0-9]*', `${tag}^`);
  const files = git('diff', '--name-only', previous, tag, '--', folder);
  write(`changed=${String(files !== '')}`);
  return 0;
}

await runIfEntry(import.meta.url, main);
