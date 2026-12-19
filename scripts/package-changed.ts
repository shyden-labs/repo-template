export const USAGE = 'usage: node scripts/package-changed.ts <folder> <vX.Y.Z tag>';

/** Not written yet: its tests come first (shyden-labs/repo-template#391). */
export function main(args: string[], write: (line: string) => void): number {
  write(`not written: ${args.length}`);
  return -1;
}
