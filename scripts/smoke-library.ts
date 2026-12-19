/**
 * Checks a library as npm serves it, after its release is approved (shyden-labs/repo-template#440): the smoke test
 * of a publish. `smoke-library.yml` runs it.
 *
 *   node scripts/smoke-library.ts @shyden-labs/playwright-devices 1.2.3
 *
 * It fails, with one annotation for each problem, unless npm shows that exact version, it installs in an empty
 * folder, every entry in its `exports` imports, and each of its commands answers `--help` with success, as the GNU
 * coding standards ask (https://www.gnu.org/prep/standards/html_node/_002d_002dhelp.html).
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runIfEntry } from './cli.ts';
import { toolPath } from './tools.ts';

export interface Result {
  status: number | null;
  stdout: string;
  stderr: string;
}
export type Run = (command: string, args: string[], cwd: string) => Result;
export interface Published {
  name: string;
  exports?: unknown;
  bin?: Record<string, string>;
}

export const USAGE = 'usage: node scripts/smoke-library.ts <package> <x.y.z>';

const PACKAGE = /^(?:@[a-z0-9][\w.-]*\/)?[a-z0-9][\w.-]*$/;
const VERSION = /^\d+\.\d+\.\d+(?:-[\w.-]+)?$/;

/** Runs a command for at most a minute. A command that never started says why where its errors go. */
export const start: Run = (command, args, cwd) => {
  const { status, stdout, stderr, error } = spawnSync(command, args, { cwd, encoding: 'utf8', timeout: 60_000 });
  return { status, stdout, stderr: error === undefined ? stderr : error.message };
};

/** What a project can import from the package: each entry its `exports` names, or the package alone. */
export function entries(name: string, exported: unknown): string[] {
  if (typeof exported !== 'object' || exported === null) return [name];
  const named = Object.entries(exported).filter(([key]) => key.startsWith('.'));
  if (named.length === 0) return [name];
  return named
    .filter(([, target]) => target !== null)
    .map(([key]) => {
      if (key.includes('*')) throw new Error(`exports has the pattern ${key}, whose files it does not list: name each entry`);
      return `${name}${key.slice(1)}`;
    });
}

/** Installs `spec` in the empty `folder` and returns each thing that does not work there. */
export function problems(spec: string, library: Published, folder: string, run: Run = start): string[] {
  const install = run(toolPath('npm'), ['install', '--ignore-scripts', '--no-audit', '--no-fund', spec], folder);
  if (install.status !== 0) return [`${spec} does not install: ${install.stderr}`];
  const found: string[] = [];
  for (const entry of entries(library.name, library.exports)) {
    const json = entry.endsWith('.json') ? ', { with: { type: "json" } }' : '';
    const loaded = run(process.execPath, ['--input-type=module', '--eval', `await import("${entry}"${json})`], folder);
    if (loaded.status !== 0) found.push(`${entry} does not import: ${loaded.stderr}`);
  }
  for (const command of Object.keys(library.bin ?? {})) {
    const help = run(join(folder, 'node_modules', '.bin', command), ['--help'], folder);
    if (help.status !== 0) found.push(`${command} --help does not end with success: ${help.stderr}`);
  }
  return found;
}

export function main(
  args: string[],
  run: Run = start,
  write: (line: string) => void = (line) => void process.stdout.write(`${line}\n`),
): number {
  const [name = '', version = '', ...rest] = args;
  if (!PACKAGE.test(name) || !VERSION.test(version) || rest.length > 0) throw new Error(USAGE);
  const spec = `${name}@${version}`;
  const fail = (problem: string): void => {
    write(`::error title=smoke-library::${problem.replaceAll('%', '%25').replaceAll('\r', '%0D').replaceAll('\n', '%0A')}`);
  };
  const folder = mkdtempSync(join(tmpdir(), 'smoke-library-'));
  try {
    writeFileSync(join(folder, 'package.json'), '{ "private": true }\n');
    const shown = run(toolPath('npm'), ['view', spec, 'name', 'version', 'exports', 'bin', '--json'], folder);
    if (shown.status !== 0) {
      fail(`npm does not show ${spec}: ${shown.stderr}`);
      return 1;
    }
    const library = JSON.parse(shown.stdout) as Published;
    const found = problems(spec, library, folder, run);
    found.forEach(fail);
    if (found.length > 0) return 1;
    const imported = entries(library.name, library.exports).length;
    write(`${spec} installs; entries imported: ${imported}, commands answering --help: ${Object.keys(library.bin ?? {}).length}`);
    return 0;
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

await runIfEntry(import.meta.url, main);
