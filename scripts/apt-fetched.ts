// Stub so the red tests compile (shyden-labs/repo-template#505); the parser comes next.
export const USAGE = '';

export interface Io {
  read: (path: string) => string;
  error: (text: string) => void;
  log: (text: string) => void;
}

export const defaultIo: Io = {
  read: () => '',
  error: () => undefined,
  log: () => undefined,
};

export function aptFetched(log: string): boolean | null {
  return log === log ? null : null;
}

export function main(args: string[], io: Io = defaultIo): number {
  return args.length + io.read('').length + 99;
}
