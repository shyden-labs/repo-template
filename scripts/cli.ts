/**
 * Runs a script's `main` when that script is the program node started, and
 * does nothing when a test imports it. Every script's entry goes through here,
 * so the started-or-imported branch is tested once, in-process, and each
 * script's own last line always runs (issue shyden-labs/repo-template#32).
 *
 *   await runIfEntry(import.meta.url, main);
 *
 * The call is awaited at the top of the module, so an error thrown by `main`
 * rejects the module and node prints it and exits 1.
 *
 * The code `main` returns is set as `process.exitCode`, never passed to
 * `process.exit`: that ends node at once, losing any piped write past the 64 KB
 * buffer (Node's docs, https://nodejs.org/api/process.html#processexitcode;
 * shyden-labs/repo-template#371). Node ends by itself once the writes are done.
 */
import { existsSync, realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export interface Proc {
  argv: string[];
  exitCode?: number | string | null | undefined;
}

export async function runIfEntry(
  moduleUrl: string,
  main: (args: string[]) => number | Promise<number>,
  proc: Proc = process,
  // An installed npm bin starts through node_modules/.bin/<name>, a link, so the program is resolved to the file it
  // names before the two are compared (shyden-labs/repo-template#393).
  resolve: (path: string) => string = (path) => (existsSync(path) ? realpathSync(path) : path),
): Promise<void> {
  const program = proc.argv[1];
  if (program === undefined || moduleUrl !== pathToFileURL(resolve(program)).href) return;
  // An async main (one that reads over HTTP) is waited for; its rejection is left to node, which prints it and exits 1.
  proc.exitCode = await main(proc.argv.slice(2));
}
