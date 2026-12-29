// browsers.yml keeps apt's downloads for `playwright install --with-deps` in actions/cache
// (shyden-labs/repo-template#505) and says whether apt downloaded anything, so the self-test can prove a cache hit
// downloads nothing. apt prints one `Need to get <size> of archives.` line per install: `0 B` (or `0 B/<total>`) when
// every package was already in its archive folder. The install step saves its output to a file and runs:
//
//   node scripts/apt-fetched.ts <install log>
//
// It prints `apt-fetched=true|false` for $GITHUB_OUTPUT.
import { readFileSync } from 'node:fs';
import { runIfEntry } from './cli.ts';

export const USAGE = 'usage: node scripts/apt-fetched.ts <install log>';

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

const NEED_TO_GET = /^Need to get ([\d.,]+) [kMG]?B\b/;

/** Whether any apt install in the log downloaded a non-zero amount; a log with no apt install downloaded nothing. */
export function aptFetched(log: string): boolean {
  return log.split(/\r?\n/).some((line) => {
    const size = NEED_TO_GET.exec(line)?.[1];
    return size !== undefined && Number(size.replaceAll(',', '')) > 0;
  });
}

export function main(args: string[], io: Io = defaultIo): number {
  const [file] = args;
  if (!file) {
    io.error(USAGE);
    return 2;
  }
  io.log(`apt-fetched=${String(aptFetched(io.read(file)))}`);
  return 0;
}

await runIfEntry(import.meta.url, main);
