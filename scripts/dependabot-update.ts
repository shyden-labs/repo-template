/**
 * Brings each of Dependabot's open pull requests that is behind its base up to date, as the project's App
 * (shyden-labs/repo-template#317). The CI design's Dependencies section: Dependabot's own docs disagree on
 * whether it updates a pull request that falls behind `main`, and an update made by a CI job's own token
 * starts no checks, so a session runs this from the laptop, where gh acts as the App.
 *
 *   node scripts/dependabot-update.ts <owner/repo>
 *
 * After it, each updated pull request's checks run again; a green one then merges as usual.
 */
import { execFileSync } from 'node:child_process';
import { runIfEntry } from './cli.ts';
import { toolPath } from './tools.ts';

export const USAGE = 'usage: node scripts/dependabot-update.ts <owner/repo>';

/** A pull request as `gh pr list --json number,mergeStateStatus` gives it. */
export interface PullState {
  number: number;
  mergeStateStatus: string;
}

/** The numbers of the pull requests GitHub reports as behind their base, smallest first. */
export function behindPulls(pulls: PullState[]): number[] {
  return pulls
    .filter((pull) => pull.mergeStateStatus === 'BEHIND')
    .map((pull) => pull.number)
    .sort((a, b) => a - b);
}

export function main(args: string[], say: (line: string) => void = (line) => void process.stdout.write(`${line}\n`)): number {
  const [repo] = args;
  if (args.length !== 1 || repo === undefined || !/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new Error(USAGE);
  const gh = (ghArgs: string[]): string => execFileSync(toolPath('gh'), ghArgs, { encoding: 'utf8' });
  const listed = JSON.parse(
    gh(['pr', 'list', '-R', repo, '--author', 'app/dependabot', '--state', 'open', '--json', 'number,mergeStateStatus']),
  ) as PullState[];
  const behind = behindPulls(listed);
  if (behind.length === 0) {
    say(`${repo}: none of Dependabot's open pull requests is behind its base.`);
    return 0;
  }
  for (const number of behind) {
    gh(['pr', 'update-branch', String(number), '-R', repo]);
    say(`${repo}#${number}: brought up to date with its base; its checks start again.`);
  }
  return 0;
}

await runIfEntry(import.meta.url, main);
