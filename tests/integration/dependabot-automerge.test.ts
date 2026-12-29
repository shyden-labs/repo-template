import { spawn } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parse } from 'yaml';

/**
 * dependabot-automerge.yml's merge step, the real script with a stand-in `gh` (shyden-labs/repo-template#526).
 * Measured 2026-12-29 on shyden-labs/hands-on#327 (job 162118028779): `gh pr merge --auto` answered
 * "502 Bad Gateway" one second after GitHub had turned auto-merge on, and the failed job stopped the update merging.
 * The step reads the pull request back and reports what is true; it never asks twice.
 */
interface Step {
  run?: string;
}
const { jobs } = parse(readFileSync('.github/workflows/dependabot-automerge.yml', 'utf8')) as {
  jobs: { automerge: { steps: Step[] } };
};
const script = jobs.automerge.steps.find((step) => step.run?.includes('gh pr merge --auto'))?.run ?? '';

let work: string;

/** The stand-in `gh`: `required` checks on the base, how `pr merge` answers, and whether `pr view` reads auto-merge on. */
function standIn(required: number, merge: 'ok' | '502', autoMergeOn: boolean): void {
  const checks = Array.from({ length: required }, (_, i) => ({ context: `check-${String(i)}` }));
  const rules = JSON.stringify([{ type: 'required_status_checks', parameters: { required_status_checks: checks } }]);
  const view = JSON.stringify({ autoMergeRequest: autoMergeOn ? { enabledAt: '2026-12-28T23:38:40Z' } : null });
  writeFileSync(join(work, 'rules.json'), rules);
  writeFileSync(join(work, 'view.json'), view);
  writeFileSync(
    join(work, 'gh'),
    `#!/usr/bin/env bash
echo "$*" >> "${work}/calls.log"
case "$1 $2" in
  "api repos/"*) cat "${work}/rules.json" ;;
  "pr merge") ${merge === 'ok' ? 'exit 0' : `echo 'non-200 OK status code: 502 Bad Gateway' >&2; exit 1`} ;;
  "pr view") jq -r "\${@: -1}" "${work}/view.json" ;;
  *) echo "unexpected gh call: $*" >&2; exit 2 ;;
esac
`,
  );
  chmodSync(join(work, 'gh'), 0o755);
}

function runStep(): Promise<{ code: number | null; output: string }> {
  const child = spawn('bash', ['-e', '-c', script], {
    cwd: work,
    env: {
      PATH: `${work}:${process.env['PATH'] ?? ''}`,
      PR_URL: 'https://github.com/shyden-labs/hands-on/pull/327',
      REPO: 'shyden-labs/hands-on',
      BASE: 'main',
    },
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

const calls = (): string[] => (existsSync(join(work, 'calls.log')) ? readFileSync(join(work, 'calls.log'), 'utf8').trim().split('\n') : []);

beforeEach(() => {
  work = mkdtempSync(join(tmpdir(), 'automerge-'));
});
afterEach(() => {
  rmSync(work, { recursive: true, force: true });
});

describe("dependabot-automerge.yml's merge step", () => {
  it('passes when the merge command answers an error but the pull request reads auto-merge on', async () => {
    standIn(3, '502', true);
    const { code, output } = await runStep();
    expect(code).toBe(0);
    expect(output).toContain('502 Bad Gateway');
    expect(output).toContain('::notice title=automerge::');
    expect(calls().filter((call) => call.startsWith('pr merge'))).toHaveLength(1);
  });

  it('fails by name when the merge command answers an error and the pull request reads auto-merge off', async () => {
    standIn(3, '502', false);
    const { code, output } = await runStep();
    expect(code).toBe(1);
    expect(output).toContain('::error title=automerge::');
    expect(calls().filter((call) => call.startsWith('pr merge'))).toHaveLength(1);
  });

  it('passes without reading the pull request back when the merge command succeeds', async () => {
    standIn(3, 'ok', true);
    const { code } = await runStep();
    expect(code).toBe(0);
    expect(calls().some((call) => call.startsWith('pr view'))).toBe(false);
  });

  it('leaves the update for a session when the base requires no check', async () => {
    standIn(0, 'ok', false);
    const { code, output } = await runStep();
    expect(code).toBe(0);
    expect(output).toContain('requires no checks yet');
    expect(calls().some((call) => call.startsWith('pr merge'))).toBe(false);
  });
});
