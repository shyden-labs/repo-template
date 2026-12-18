// Stub for the red commit (shyden-labs/repo-template#405): the tests compile against it and fail.
export const USAGE = '';

export interface Named {
  field: string;
  path: string;
}

export interface Io {
  read: (path: string) => string;
  error: (text: string) => void;
  log: (text: string) => void;
}

export function namedFiles(pkg: Record<string, unknown>): Named[] {
  throw new Error(`namedFiles is not written yet: ${JSON.stringify(pkg)}`);
}

export function missingFiles(pkg: Record<string, unknown>, entries: readonly string[]): Named[] {
  throw new Error(`missingFiles is not written yet: ${JSON.stringify(pkg)} ${entries.join(' ')}`);
}

export function main(args: string[], io: Io): number {
  io.log(`main is not written yet: ${args.join(' ')}`);
  return 0;
}
