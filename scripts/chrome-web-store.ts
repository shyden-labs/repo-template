export const USAGE = '';
export interface Io {
  readFile(path: string): Buffer;
  say(line: string): void;
  sleep(ms: number): Promise<void>;
}
export function run(...args: [string[], Record<string, string>, typeof fetch, Io]): Promise<number> {
  return Promise.resolve(args.length - 5);
}
