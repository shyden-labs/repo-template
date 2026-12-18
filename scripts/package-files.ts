// A library's release refuses a tarball that lacks a file its package.json names (shyden-labs/repo-template#405).
// `npm pack` runs only the package's own lifecycle scripts, so a library with no `prepack` packs no build
// (docs.npmjs.com/cli/using-npm/scripts). release-library.yml lists the tarball (`tar -tzf`) and extracts its
// package.json, then runs this on both files before anything is staged:
//
//   node scripts/package-files.ts <package.json> <file list>
//
// The fields are the ones a package is loaded through: `main` (Node's "Modules: Packages": the file, the file with
// .js, .json or .node added, or a folder's index; index.js when neither main nor exports is set), `exports` (exact
// paths, or `*` patterns that must match a file) and `bin` (npm links the named file).
import { readFileSync } from 'node:fs';
import { runIfEntry } from './cli.ts';

export const USAGE = 'usage: node scripts/package-files.ts <package.json> <file list>';

export interface Named {
  field: string;
  path: string;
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

const MAIN_SUFFIXES = ['', '.js', '.json', '.node', '/index.js', '/index.json', '/index.node'];

/** A path as package.json writes it, without its leading ./ or a trailing /. */
function clean(path: string): string {
  return path.replace(/^\.\//, '').replace(/\/$/, '');
}

/** Every file path an exports value names, with the field path that names it; null targets are skipped. */
function exportsPaths(value: unknown, field: string): Named[] {
  if (typeof value === 'string') return [{ field, path: clean(value) }];
  if (Array.isArray(value)) return value.flatMap((item: unknown, i) => exportsPaths(item, `${field}[${String(i)}]`));
  if (typeof value === 'object' && value !== null) {
    return Object.entries(value).flatMap(([key, item]) =>
      exportsPaths(item, key.startsWith('.') ? `${field}[${JSON.stringify(key)}]` : `${field}.${key}`),
    );
  }
  return [];
}

/** The files package.json names in main, bin and exports, in that order. */
export function namedFiles(pkg: Record<string, unknown>): Named[] {
  const named: Named[] = [];
  if (typeof pkg.main === 'string') named.push({ field: 'main', path: clean(pkg.main) });
  if (typeof pkg.bin === 'string') named.push({ field: 'bin', path: clean(pkg.bin) });
  else if (typeof pkg.bin === 'object' && pkg.bin !== null) {
    for (const [command, path] of Object.entries(pkg.bin)) {
      if (typeof path === 'string') named.push({ field: `bin.${command}`, path: clean(path) });
    }
  }
  named.push(...exportsPaths(pkg.exports, 'exports'));
  return named;
}

/** Whether a `*` pattern (which stands for any text, folders included) matches one of the files. */
function patternMatches(pattern: string, files: ReadonlySet<string>): boolean {
  const literal = pattern.split('*').map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&'));
  const regex = new RegExp(`^${literal.join('.+')}$`);
  return [...files].some((file) => regex.test(file));
}

/** The named files the tarball's entries (package/<path>) do not hold. */
export function missingFiles(pkg: Record<string, unknown>, entries: readonly string[]): Named[] {
  const files = new Set(entries.map((entry) => entry.replace(/^package\//, '')));
  return namedFiles(pkg).filter(({ field, path }) => {
    if (path.includes('*')) return !patternMatches(path, files);
    if (field === 'main') return !MAIN_SUFFIXES.some((suffix) => files.has(path + suffix));
    return !files.has(path);
  });
}

export function main(args: string[], io: Io = defaultIo): number {
  const [pkgPath, listPath] = args;
  if (args.length !== 2 || pkgPath === undefined || listPath === undefined) {
    io.error(USAGE);
    return 2;
  }
  const pkg = JSON.parse(io.read(pkgPath)) as Record<string, unknown>;
  const entries = io.read(listPath).split('\n').filter(Boolean);
  // Node's "Modules: Packages": with no main and no exports, the package loads index.js.
  const byDefault = pkg.main === undefined && pkg.exports === undefined;
  const checked = byDefault ? { ...pkg, main: 'index.js' } : pkg;
  const missing = missingFiles(checked, entries);
  for (const { field, path } of missing) {
    const named = byDefault && field === 'main' ? 'main (default)' : field;
    io.error(
      `::error title=release-library::The tarball has no ${path}, which package.json names in ${named}. ` +
        'Build the package in a prepack script (docs.npmjs.com/cli/using-npm/scripts).',
    );
  }
  if (missing.length > 0) return 1;
  io.log(`The tarball holds the ${String(namedFiles(checked).length)} files package.json names`);
  return 0;
}

await runIfEntry(import.meta.url, main);
