import { spawn } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

/**
 * The self-test asserts' GitHub API reads (shyden-labs/repo-template#497): the real script, with a stand-in `gh`. A
 * server error (5xx) is tried again, a pause apart, each failure named, failing by name at the third; a client
 * error (4xx) fails at once (Shyden, 2026-12-28: API reads count as downloads, "5xx only"). Measured 2026-12-28:
 * one 502 failed `assert-browsers-mac` on run 52193422944 although every case had passed.
 */
let work: string;

/** Writes the stand-in `gh`: call N answers `answers[N - 1]` (the last one for every later call). */
function standIn(...answers: ('ok' | '502' | '404')[]): void {
  const bin = join(work, 'bin');
  mkdirSync(bin, { recursive: true });
  const cases = answers.map((a, i) => `  ${i + 1}) a=${a} ;;`).join('\n');
  writeFileSync(
    join(bin, 'gh'),
    `#!/usr/bin/env bash
n=1; [ -f "${work}/calls.log" ] && n=$(( $(wc -l < "${work}/calls.log") + 1 ))
echo "$*" >> "${work}/calls.log"
case "$n" in
${cases}
  *) a=${answers.at(-1) ?? 'ok'} ;;
esac
case "$a" in
  ok) echo '{"read":true}' ;;
  502) echo "gh: Server Error (HTTP 502)" >&2; exit 1 ;;
  404) echo "gh: Not Found (HTTP 404)" >&2; exit 1 ;;
esac
`,
  );
  chmodSync(join(bin, 'gh'), 0o755);
}

function read(...args: string[]): Promise<{ code: number | null; stdout: string; output: string }> {
  const child = spawn('bash', [join(process.cwd(), 'scripts', 'gh-api-read.sh'), ...args], {
    env: { PATH: `${join(work, 'bin')}:${process.env['PATH'] ?? ''}`, GH_API_PAUSE_SECONDS: '0' },
  });
  let stdout = '';
  let output = '';
  child.stdout.on('data', (chunk: Buffer) => {
    stdout += chunk.toString();
    output += chunk.toString();
  });
  child.stderr.on('data', (chunk: Buffer) => (output += chunk.toString()));
  return new Promise((resolve) =>
    child.on('close', (code) => {
      resolve({ code, stdout, output });
    }),
  );
}

const calls = (): string[] => readFileSync(join(work, 'calls.log'), 'utf8').trim().split('\n');

beforeEach(() => {
  work = mkdtempSync(join(tmpdir(), 'gh-api-read-'));
});

afterEach(() => {
  rmSync(work, { recursive: true, force: true });
});

describe('gh-api-read.sh', () => {
  it('prints what gh api answers, passing every argument through', async () => {
    standIn('ok');
    const { code, stdout } = await read('--paginate', 'repos/o/r/actions/runs/1/jobs', '--jq', '.jobs[].id');
    expect(code).toBe(0);
    expect(stdout).toBe('{"read":true}\n');
    expect(calls()).toEqual(['api --paginate repos/o/r/actions/runs/1/jobs --jq .jobs[].id']);
  });

  it('tries a server error again, names each failed try, and fails by name at the third', async () => {
    standIn('502');
    const { code, stdout, output } = await read('repos/o/r/releases/latest');
    expect(code).toBe(1);
    expect(stdout).not.toContain('{"read":true}');
    expect(calls()).toHaveLength(3);
    for (const attempt of [1, 2, 3]) {
      expect(output).toContain(`::warning::Reading repos/o/r/releases/latest, try ${attempt} of 3, failed: gh: Server Error (HTTP 502)`);
    }
    expect(output).toContain('::error title=github-api::repos/o/r/releases/latest could not be read in 3 tries');
  });

  it('passes when a try after a server error succeeds, printing only the answer', async () => {
    standIn('502', 'ok');
    const { code, stdout } = await read('repos/o/r/releases/latest');
    expect(code).toBe(0);
    expect(stdout).toBe('{"read":true}\n');
    expect(calls()).toHaveLength(2);
  });

  it('fails at once on a client error, showing it, with no second try', async () => {
    standIn('404');
    const { code, output } = await read('repos/o/r/releases/latest');
    expect(code).toBe(1);
    expect(calls()).toHaveLength(1);
    expect(output).toContain('gh: Not Found (HTTP 404)');
    expect(output).not.toContain('::warning::');
  });
});
