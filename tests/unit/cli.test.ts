import { describe, it, expect } from 'vitest';
import { pathToFileURL } from 'node:url';
import { runIfEntry } from '../../scripts/cli.ts';

/**
 * Every script's command-line entry goes through `runIfEntry`, so the branch
 * that decides "was I started, or imported?" lives in one place and is tested
 * here in-process, with a stand-in for `process` (issue shyden-labs/repo-template#32: every line runs,
 * and a unit test starts no process).
 */

const SCRIPT = '/repo/scripts/tool.ts';
const URL_OF_SCRIPT = pathToFileURL(SCRIPT).href;

/** A stand-in `process` and `main`, each recording what it was given. */
function harness(argv: string[]) {
  const exits: number[] = [];
  const ran: string[][] = [];
  // `exit` is kept on the stand-in only to prove it is never called: it ends node before a piped write is flushed.
  const proc: { argv: string[]; exitCode?: number; exit: (code: number) => void } = {
    argv,
    exit: (code: number) => void exits.push(code),
  };
  return {
    proc,
    main: (args: string[]) => (ran.push(args), 3),
    exits,
    ran,
  };
}

describe('runIfEntry', () => {
  it('runs main with the arguments after the script, and sets its code as the exit code without exiting', async () => {
    const h = harness(['node', SCRIPT, 'a', 'b']);
    await runIfEntry(URL_OF_SCRIPT, h.main, h.proc);
    expect(h.ran).toEqual([['a', 'b']]);
    expect(h.proc.exitCode).toBe(3);
    expect(h.exits).toEqual([]);
  });

  it('waits for an async main, then sets the code it resolves to as the exit code', async () => {
    const h = harness(['node', SCRIPT]);
    await runIfEntry(URL_OF_SCRIPT, () => Promise.resolve(4), h.proc);
    expect(h.proc.exitCode).toBe(4);
    expect(h.exits).toEqual([]);
  });

  it('does nothing when another file is the program (the script was imported)', async () => {
    const h = harness(['node', '/repo/node_modules/vitest/vitest.mjs']);
    await runIfEntry(URL_OF_SCRIPT, h.main, h.proc);
    expect(h.ran).toEqual([]);
    expect(h.proc.exitCode).toBeUndefined();
    expect(h.exits).toEqual([]);
  });

  it('does nothing when there is no program path at all', async () => {
    const h = harness(['node']);
    await runIfEntry(URL_OF_SCRIPT, h.main, h.proc);
    expect(h.ran).toEqual([]);
    expect(h.exits).toEqual([]);
  });

  it('defaults to the real process, which a test file is never the entry of', async () => {
    const h = harness([]);
    await runIfEntry(URL_OF_SCRIPT, h.main);
    expect(h.ran).toEqual([]);
  });

  // shyden-labs/repo-template#393: an installed npm bin starts through node_modules/.bin/<name>, a symlink, so
  // argv[1] names the link, not the module; it is resolved before the two are compared.
  const BIN = '/repo/node_modules/.bin/tool';
  const linksTo = (target: string) => (path: string) => (path === BIN ? target : path);

  it('runs main when the program is a link to the script', async () => {
    const h = harness(['node', BIN, 'a']);
    await runIfEntry(URL_OF_SCRIPT, h.main, h.proc, linksTo(SCRIPT));
    expect(h.ran).toEqual([['a']]);
    expect(h.proc.exitCode).toBe(3);
  });

  it('does nothing when the program is a link to another file', async () => {
    const h = harness(['node', BIN, 'a']);
    await runIfEntry(URL_OF_SCRIPT, h.main, h.proc, linksTo('/repo/scripts/other.ts'));
    expect(h.ran).toEqual([]);
    expect(h.proc.exitCode).toBeUndefined();
  });

  it('compares a program path that does not exist as it is', async () => {
    const h = harness(['node', SCRIPT]);
    await runIfEntry(URL_OF_SCRIPT, h.main, h.proc);
    expect(h.ran).toEqual([[]]);
  });
});
