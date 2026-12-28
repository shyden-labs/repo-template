// release-library.yml's stage step reads the package npm staged from `npm stage publish`'s output
// (shyden-labs/repo-template#504). npm 11.21 prints `+ <name>@<version> (staged with id <uuid>)`; --dry-run and
// earlier releases print `+ <name>@<version> (staged)`. The stable part is read: the `+ <name>@<version>` line and the
// word "staged", with the id when npm gives one. The step saves npm's output to a file and runs:
//
//   node scripts/npm-staged.ts <npm output file>
//
// It prints `staged=<name>@<version>` and `staged-id=<id or nothing>` for $GITHUB_OUTPUT, or fails by name.
import { readFileSync } from 'node:fs';
import { runIfEntry } from './cli.ts';

export const USAGE = 'usage: node scripts/npm-staged.ts <npm output file>';

export interface Staged {
  pkg: string;
  id: string;
}

export interface Io {
  read: (path: string) => string;
  error: (text: string) => void;
  log: (text: string) => void;
}

export const defaultIo: Io = {
  read: (path) => readFileSync(path, 'utf8'),
  error: (text) => {
    console.error(text);
  },
  log: (text) => {
    console.log(text);
  },
};

const STAGED_LINE = /^\+ (\S+@\S+) \(staged(?: with id (\S+))?\)$/;

/** The package npm staged, and its staged id ('' when npm printed none), or null when no line says one was staged. */
export function parseStaged(out: string): Staged | null {
  for (const line of out.split(/\r?\n/)) {
    const match = STAGED_LINE.exec(line);
    if (match?.[1]) return { pkg: match[1], id: match[2] ?? '' };
  }
  return null;
}

export function main(args: string[], io: Io = defaultIo): number {
  const [file] = args;
  if (!file) {
    io.error(USAGE);
    return 2;
  }
  const staged = parseStaged(io.read(file));
  if (!staged) {
    io.error('::error title=release-library::npm named no staged package');
    return 1;
  }
  io.log(`staged=${staged.pkg}`);
  io.log(`staged-id=${staged.id}`);
  return 0;
}

await runIfEntry(import.meta.url, main);
