/**
 * Checks a library as npm serves it, after its release is approved (shyden-labs/repo-template#440).
 *
 *   node scripts/smoke-library.ts @shyden-labs/playwright-devices 1.2.3
 */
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

function unwritten(...given: unknown[]): never {
  throw new Error(`not written yet (${String(given.length)} given)`);
}

export const start: Run = (command, args, cwd) => unwritten(command, args, cwd);

export function entries(name: string, exported: unknown): string[] {
  return unwritten(name, exported);
}

export function problems(spec: string, library: Published, folder: string, run: Run = start): string[] {
  return unwritten(spec, library, folder, run);
}

export function main(args: string[], run: Run = start, write: (line: string) => void = () => undefined): number {
  return unwritten(args, run, write);
}
