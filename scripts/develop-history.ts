/**
 * develop takes squashed tickets, and one kind of merge commit alone: main merged back in, so a
 * security fix released from main returns to develop (issue shyden-labs/repo-template#236;
 * Shyden 2026-11-29, global CLAUDE.md "One release process, every project"). Each commit a push
 * brings to develop is judged: a merge commit passes only with two parents, the second on main.
 *
 *   node scripts/develop-history.ts <before sha> <after sha>
 *
 * Run by `.github/workflows/ci.yml` on every push to develop. A branch's first push has no
 * earlier commit (GitHub sends forty zeros), so only the pushed commit is judged.
 */
import { execFileSync, type ExecFileSyncOptionsWithStringEncoding } from 'node:child_process';
import { runIfEntry } from './cli.ts';
import { toolPath } from './tools.ts';

export interface Deps {
  git(args: string[]): string;
  /** Whether origin/main holds the commit. */
  onMain(sha: string): boolean;
  log(line: string): void;
}

const RULE = 'develop takes a merge from main alone';

/** Each wrong merge among `commits`, each given as its SHA then its parents. */
export function judge(commits: string[][], onMain: (sha: string) => boolean): string[] {
  return commits.flatMap((commit) => {
    const short = String(commit[0]).slice(0, 7);
    const parents = commit.slice(1);
    if (parents.length < 2) return [];
    if (parents.length > 2) return [`${short} has ${parents.length} parents: ${RULE}`];
    // Exactly two parents: the second is what was merged in.
    const merged = String(parents[1]);
    return onMain(merged) ? [] : [`${short} merges ${merged.slice(0, 7)}, which main does not hold: ${RULE}`];
  });
}

const NO_COMMIT = /^0{40}$/;
const USAGE = 'node scripts/develop-history.ts <before sha> <after sha>';

export function main(args: string[], deps: Deps = realDeps()): number {
  const [before, after] = args;
  if (args.length !== 2 || before === undefined || after === undefined) {
    deps.log(`::error title=Usage::${USAGE}`);
    return 1;
  }
  const range = NO_COMMIT.test(before) ? ['-1', after] : [`${before}..${after}`];
  const commits = deps
    .git(['rev-list', '--parents', ...range])
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => line.split(' '));
  const problems = judge(commits, (sha) => deps.onMain(sha));
  for (const problem of problems) deps.log(`::error title=develop took a merge from outside main::${problem}`);
  if (problems.length > 0) return 1;
  deps.log(`Commits judged on develop: ${commits.length}. None is a merge from anywhere but main.`);
  return 0;
}

const OPTIONS: ExecFileSyncOptionsWithStringEncoding = { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] };

export function realDeps(): Deps {
  return {
    git: (args) => execFileSync(toolPath('git'), args, OPTIONS),
    onMain: (sha) => {
      try {
        execFileSync(toolPath('git'), ['merge-base', '--is-ancestor', sha, 'origin/main'], OPTIONS);
        return true;
      } catch (error) {
        // git exits 1 for "not an ancestor", and otherwise for a real failure.
        if ((error as { status?: unknown }).status === 1) return false;
        throw error;
      }
    },
    log: (line) => {
      console.log(line);
    },
  };
}

await runIfEntry(import.meta.url, main);
