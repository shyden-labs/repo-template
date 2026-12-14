export const USAGE = '';
export interface Io {
  readFile(path: string): Buffer;
  say(line: string): void;
  sleep(ms: number): Promise<void>;
}
export const processIo: Io = {
  readFile: () => Buffer.alloc(0),
  say: () => undefined,
  sleep: () => Promise.resolve(),
};
export function run(...args: [string[], Record<string, string>, typeof fetch, Io]): Promise<number> {
  return Promise.resolve(args.length - 5);
}
export function main(args: string[]): Promise<number> {
  return Promise.resolve(args.length - 100);
}
