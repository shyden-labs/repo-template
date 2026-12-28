// Stub so the red tests compile (shyden-labs/repo-template#504); the parser comes next.
export const USAGE = '';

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
  read: () => '',
  error: () => undefined,
  log: () => undefined,
};

export function parseStaged(out: string): Staged | null {
  return out === out ? null : null;
}

export function main(args: string[], io: Io = defaultIo): number {
  return args.length + io.read('').length + 99;
}
