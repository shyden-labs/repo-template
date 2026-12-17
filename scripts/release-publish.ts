/**
 * Publishes a web release's pre-release with its build kept on it (shyden-labs/repo-template#313; design,
 * Releases step 3), as GitHub documents for immutable releases: draft, attach, then publish, which
 * `gh release create` does in one command.
 *
 *   node scripts/release-publish.ts <vX.Y.Z tag> <build file> [--dry-run]
 *
 * release-web.yml runs it in its publish job, the only one holding `contents: write`. With --dry-run it prints
 * the command and runs nothing: the pull-request self-test proves it that way, since no pull-request run may
 * write. Every refusal is printed as an error annotation, not only the first.
 */
import { execFileSync } from 'node:child_process';
import { statSync } from 'node:fs';
import { runIfEntry } from './cli.ts';
import { toolPath } from './tools.ts';

export const USAGE = 'usage: node scripts/release-publish.ts <vX.Y.Z tag> <build file> [--dry-run]';

const RELEASE_TAG = /^v\d+\.\d+\.\d+$/;

/** What the script does to the world, so a test can stand in for each part. */
export interface Io {
  run(args: string[]): void;
  say(line: string): void;
  /** The file's size in bytes, or nothing when no file is there. */
  size(path: string): number | undefined;
}

export const defaultIo: Io = {
  run: (args) => void execFileSync(toolPath('gh'), args, { stdio: 'inherit' }),
  say: (line) => void process.stdout.write(`${line}\n`),
  size: (path) => {
    const stats = statSync(path, { throwIfNoEntry: false });
    return stats?.isFile() === true ? stats.size : undefined;
  },
};

/** The design's command: the tag must already exist, the release is a pre-release, and GitHub writes its notes. */
export function publishArgs(tag: string, asset: string): string[] {
  return ['release', 'create', tag, '--verify-tag', '--prerelease', '--generate-notes', asset];
}

export function main(args: string[], io: Io = defaultIo): number {
  const dryRun = args.filter((arg) => arg === '--dry-run').length;
  const positional = args.filter((arg) => arg !== '--dry-run');
  const [tag, asset] = positional;
  if (
    dryRun > 1 ||
    positional.length !== 2 ||
    tag === undefined ||
    asset === undefined ||
    [tag, asset].some((arg) => arg.startsWith('-'))
  ) {
    throw new Error(USAGE);
  }
  const refusals: string[] = [];
  if (!RELEASE_TAG.test(tag)) refusals.push(`${tag} is not a release tag vX.Y.Z`);
  const size = io.size(asset);
  if (size === undefined) refusals.push(`no file at ${asset}`);
  else if (size === 0) refusals.push(`${asset} is empty`);
  if (refusals.length > 0) {
    for (const refusal of refusals) io.say(`::error title=release-publish::${refusal}`);
    return 1;
  }
  const command = publishArgs(tag, asset);
  if (dryRun === 1) {
    io.say(`would run: gh ${command.join(' ')}`);
    return 0;
  }
  io.run(command);
  io.say(`published the pre-release ${tag}`);
  return 0;
}

await runIfEntry(import.meta.url, main);
