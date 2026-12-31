import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

/**
 * browsers.yml's browser install (shyden-labs/repo-template#492): the real script, with a stand-in for the project's
 * Playwright. A failed or stalled install is a failed download, tried again inside its own step, each failure named,
 * failing at the third (Shyden, 2026-12-13). Measured 2026-12-27 on run 52101402912: a try that hung printed nothing
 * and was only stopped by the step's 20-minute limit.
 */
let work: string;

/**
 * Writes the stand-in `playwright`: try N runs `behaviour[N - 1]` (the last one for every later try) and records the
 * try in calls.log. `ok` succeeds, `fail` exits 1, `hang` prints a line and sleeps past the try's limit, `roothang`
 * does the same through `sudo -- sh -c`, as Playwright's `--with-deps` runs apt as root (sudo hands a signal only to the
 * shell, so the root sleep under it lives on), `installed` fails as Playwright does for
 * a branded channel already on the runner.
 */
function standIn(...behaviour: ('ok' | 'fail' | 'hang' | 'roothang' | 'installed')[]): void {
  const bin = join(work, 'node_modules', '.bin');
  mkdirSync(bin, { recursive: true });
  const cases = behaviour.map((b, i) => `  ${i + 1}) b=${b} ;;`).join('\n');
  writeFileSync(
    join(bin, 'playwright'),
    `#!/usr/bin/env bash
n=1; [ -f "${work}/calls.log" ] && n=$(( $(wc -l < "${work}/calls.log") + 1 ))
echo "$*" >> "${work}/calls.log"
case "$n" in
${cases}
  *) b=${behaviour.at(-1) ?? 'ok'} ;;
esac
case "$b" in
  ok) echo "installed $*" ;;
  fail) echo "download failed" >&2; exit 1 ;;
  hang) echo "Downloading, then nothing"; sleep 30 ;;
  roothang)
    echo "Get:1 http://azure.archive.ubuntu.com/ubuntu noble/main amd64 libwoff1 amd64 1.0.2-2build1 [3,712 kB]"
    echo "Get:2 http://azure.archive.ubuntu.com/ubuntu noble/main amd64 libhyphen0 amd64 2.8.8-7build3 [1,024 B]"
    sudo -n -- sh -c "sleep ${ROOT_SLEEP}&& true" ;;
  installed) echo "Chrome is already installed on the system"; exit 1 ;;
esac
`,
  );
  chmodSync(join(bin, 'playwright'), 0o755);
}

function install(env: Record<string, string>): Promise<{ code: number | null; output: string }> {
  const child = spawn('bash', [join(process.cwd(), 'scripts', 'install-browsers.sh')], {
    cwd: work,
    env: { PATH: process.env['PATH'], INSTALL_TRY_SECONDS: '1', INSTALL_PAUSE_SECONDS: '0', BROWSERS: '', CHANNELS: '', ...env },
  });
  let output = '';
  child.stdout.on('data', (chunk: Buffer) => (output += chunk.toString()));
  child.stderr.on('data', (chunk: Buffer) => (output += chunk.toString()));
  return new Promise((resolve) =>
    child.on('close', (code) => {
      resolve({ code, output });
    }),
  );
}

/** The root stand-in's sleep: a length no other process on the runner uses, so cleanup finds it alone. */
const ROOT_SLEEP = '20.553';

const calls = (): string[] => readFileSync(join(work, 'calls.log'), 'utf8').trim().split('\n');

beforeEach(() => {
  work = mkdtempSync(join(tmpdir(), 'install-browsers-'));
});

afterEach(() => {
  rmSync(work, { recursive: true, force: true });
  spawnSync('sudo', ['-n', 'pkill', '-f', `sleep ${ROOT_SLEEP}`]);
});

describe('install-browsers.sh', () => {
  it('installs every browser the config can use, then each branded channel', async () => {
    standIn('ok');
    const { code } = await install({ CHANNELS: 'chrome msedge' });
    expect(code).toBe(0);
    expect(calls()).toEqual(['install --with-deps', 'install --with-deps chrome', 'install --with-deps msedge']);
  });

  it('installs only the browsers the caller names', async () => {
    standIn('ok');
    const { code } = await install({ BROWSERS: 'webkit firefox', CHANNELS: 'chrome' });
    expect(code).toBe(0);
    expect(calls()).toEqual(['install --with-deps webkit', 'install --with-deps firefox']);
  });

  it('stops a try that hangs at its limit, names it, tries again, and fails by name at the third', async () => {
    standIn('hang');
    const { code, output } = await install({ BROWSERS: 'webkit' });
    expect(code).toBe(1);
    expect(calls()).toHaveLength(3);
    for (const attempt of [1, 2, 3]) {
      expect(output).toContain(`::warning::Installing webkit, try ${attempt} of 3, timed out after 1 s`);
    }
    expect(output).toContain('::error title=browsers::webkit could not be installed in 3 tries');
  });

  // Measured 2026-12-31 on run 52935308752 (shyden-labs/repo-template#553): apt, run as root by Playwright, kept
  // downloading for 20 minutes past a 180 s try, because the runner's user cannot signal root's processes and `tee`
  // waits for every writer of the pipe. GitHub's runners give passwordless sudo, as Playwright's install needs.
  it('stops a try whose root child hangs at its limit, so three tries end long before the step does', async () => {
    expect(spawnSync('sudo', ['-n', 'true']).status, 'this test needs passwordless sudo, as GitHub runners have').toBe(0);
    standIn('roothang');
    const started = Date.now();
    const { code, output } = await install({ BROWSERS: 'webkit' });
    const seconds = (Date.now() - started) / 1000;
    expect(code).toBe(1);
    expect(output).toContain('::warning::Installing webkit, try 3 of 3, timed out after 1 s');
    // AC3: a slow mirror is named with the speed measured, never a bare timeout: 3,713 kB started in the 1 s try.
    expect(output).toContain(
      '::warning::Installing webkit, try 3 of 3, timed out after 1 s, about 3713 kB/s from azure.archive.ubuntu.com',
    );
    expect(seconds, `three 1 s tries took ${seconds} s; the root sleep of ${ROOT_SLEEP} s was not stopped`).toBeLessThan(15);
  }, 120_000);

  it("shows a hung try's output as it runs, so the log says where it stopped", async () => {
    standIn('hang', 'ok');
    const { output } = await install({ BROWSERS: 'webkit' });
    expect(output).toContain('Downloading, then nothing');
  });

  it('passes when a later try succeeds after a hang and a failure', async () => {
    standIn('hang', 'fail', 'ok');
    const { code, output } = await install({ BROWSERS: 'webkit' });
    expect(code).toBe(0);
    expect(output).toContain('::warning::Installing webkit, try 1 of 3, timed out after 1 s');
    expect(output).toContain('::warning::Installing webkit, try 2 of 3, failed');
    expect(output).not.toContain('::error');
  });

  it('takes a branded channel already on the runner as installed', async () => {
    standIn('ok', 'installed');
    const { code, output } = await install({ CHANNELS: 'chrome' });
    expect(code).toBe(0);
    expect(output).toContain('the chrome channel is already installed');
    expect(calls()).toHaveLength(2);
  });
});
