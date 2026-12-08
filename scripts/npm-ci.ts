/**
 * Every dependency install in CI, failing on any warning npm prints (issue
 * shyden-labs/repo-template#140; global rule: warnings are build failures):
 *
 *   node scripts/npm-ci.ts
 *
 * Runs `npm ci --loglevel http`, streaming its output to the log as it arrives, so a
 * stalled install still shows the last download that finished (issue
 * shyden-labs/repo-template#276; npm logs one `npm http` line as each download ends,
 * none as one starts). Then it fails naming each warning
 * line (`npm warn`, `npm WARN`, deprecations, node's own warnings). A failing
 * install, a killed npm or one that never started fails closed, naming why.
 * It runs before the install, so it imports nothing outside node.
 */
import { spawn } from 'node:child_process';
import { runIfEntry } from './cli.ts';
import { toolPath } from './tools.ts';

const WARNING = [/^npm warn\b/i, /^\(node:\d+\) (?:\[\w+\] )?\w*Warning\b/];

/** Each line of npm's output that is a warning. */
export function warnings(output: string): string[] {
  return output.split('\n').filter((line) => WARNING.some((w) => w.test(line)));
}

export function main(): Promise<number> {
  return new Promise((resolve, reject) => {
    const npm = spawn(toolPath('npm'), ['ci', '--loglevel', 'http'], { stdio: ['inherit', 'pipe', 'pipe'] });
    let output = '';
    // Each chunk goes to the log as it arrives, and is kept whole for the warning check, so a
    // warning split across two chunks is still found.
    const passOn = (log: NodeJS.WriteStream) => (chunk: string) => {
      output += chunk;
      log.write(chunk);
    };
    npm.stdout.setEncoding('utf8').on('data', passOn(process.stdout));
    npm.stderr.setEncoding('utf8').on('data', passOn(process.stderr));
    npm.on('error', (error) => {
      reject(new Error(`npm ci did not run: ${error.message}`));
    });
    npm.on('close', (status: number | null, signal: NodeJS.Signals | null) => {
      if (status !== 0) {
        reject(new Error(`npm ci exited ${status ?? `on ${String(signal)}`}`));
        return;
      }
      const found = warnings(output);
      if (found.length > 0) {
        reject(new Error(`npm ci printed ${found.length} warning(s):\n${found.join('\n')}`));
        return;
      }
      resolve(0);
    });
  });
}

await runIfEntry(import.meta.url, main);
