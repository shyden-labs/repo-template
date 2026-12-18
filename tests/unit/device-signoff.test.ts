import { describe, it, expect, vi, beforeEach } from 'vitest';
import { execFileSync } from 'node:child_process';
import { SIGNOFF_CONTEXT, USAGE, main, signoffDescription } from '../../scripts/device-signoff.ts';

/**
 * Posting Shyden's device sign-off as a commit status on the release tag's commit, as the project's App
 * (shyden-labs/repo-template#317; the CI design's Releases, step 5: the PROD gate accepts it only from that App).
 */
vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }));
vi.mock('../../scripts/tools.ts', () => ({ toolPath: (name: string) => `/fixed/${name}` }));
const gh = vi.mocked(execFileSync);
const SHA = '928f47afa853b7bb0dd6526362ed4c57506dd2a9';
const ARGS = ['shyden-labs/demo', 'v0.3.0-rc.1', '--devices', 'Pixel 9, iPhone 16, OPPO A79'];

describe('SIGNOFF_CONTEXT', () => {
  it('is the one name the PROD gate reads', () => {
    expect(SIGNOFF_CONTEXT).toBe('release / device-sign-off');
  });
});

describe('signoffDescription', () => {
  it('names the devices Shyden signed off', () => {
    expect(signoffDescription('Pixel 9, iPhone 16')).toBe('Shyden signed off every device: Pixel 9, iPhone 16');
  });

  it("refuses a list longer than GitHub's 140-character description", () => {
    expect(() => signoffDescription('x'.repeat(120))).toThrow('over 140 characters');
  });
});

describe('main', () => {
  let out: string[];
  beforeEach(() => {
    out = [];
    gh.mockReset();
  });
  const say = (line: string): void => void out.push(line);
  const calls = () => gh.mock.calls.map(([, args]) => args);

  it.each([
    ['no arguments', []],
    ['no devices', ['shyden-labs/demo', 'v0.3.0']],
    ['an empty device list', ['shyden-labs/demo', 'v0.3.0', '--devices', ' ']],
    ['a repository without its owner', ['demo', 'v0.3.0', '--devices', 'Pixel 9']],
    ['a tag that is not a version', ['shyden-labs/demo', 'main', '--devices', 'Pixel 9']],
    ['a short commit SHA', ['shyden-labs/demo', SHA.slice(0, 12), '--devices', 'Pixel 9']],
    ['another flag', ['shyden-labs/demo', 'v0.3.0', '--device', 'Pixel 9']],
  ])('refuses %s, naming the usage, and calls nothing', (_case, args) => {
    expect(() => main(args, say)).toThrow(USAGE);
    expect(gh).not.toHaveBeenCalled();
  });

  it("posts success on the tag's commit under the gate's context, then reads it back with its poster", () => {
    gh.mockReturnValueOnce(`${SHA}\n`);
    gh.mockReturnValueOnce('');
    gh.mockReturnValueOnce(JSON.stringify([{ context: SIGNOFF_CONTEXT, state: 'success', creator: { login: 'shyden-labs-demo[bot]' } }]));
    expect(main(ARGS, say)).toBe(0);
    expect(calls()).toEqual([
      ['api', 'repos/shyden-labs/demo/commits/v0.3.0-rc.1', '--jq', '.sha'],
      [
        'api',
        '-X',
        'POST',
        `repos/shyden-labs/demo/statuses/${SHA}`,
        '-f',
        'state=success',
        '-f',
        `context=${SIGNOFF_CONTEXT}`,
        '-f',
        'description=Shyden signed off every device: Pixel 9, iPhone 16, OPPO A79',
      ],
      ['api', `repos/shyden-labs/demo/commits/${SHA}/statuses`],
    ]);
    expect(out).toEqual([
      `shyden-labs/demo v0.3.0-rc.1 (${SHA.slice(0, 12)}): ${SIGNOFF_CONTEXT} is success, posted by shyden-labs-demo[bot].`,
    ]);
  });

  it('takes the full commit SHA, so a library signs off before the tag that starts its release gate', () => {
    gh.mockReturnValueOnce(`${SHA}\n`);
    gh.mockReturnValueOnce('');
    gh.mockReturnValueOnce(JSON.stringify([{ context: SIGNOFF_CONTEXT, state: 'success', creator: { login: 'shyden-labs-demo[bot]' } }]));
    expect(main(['shyden-labs/demo', SHA, '--devices', 'Pixel 9'], say)).toBe(0);
    expect(calls()[0]).toEqual(['api', `repos/shyden-labs/demo/commits/${SHA}`, '--jq', '.sha']);
    expect(calls()[1]).toContain(`repos/shyden-labs/demo/statuses/${SHA}`);
  });

  it('writes to stdout when no writer is given', () => {
    const write = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    gh.mockReturnValueOnce(SHA);
    gh.mockReturnValueOnce('');
    gh.mockReturnValueOnce(JSON.stringify([{ context: SIGNOFF_CONTEXT, state: 'success', creator: { login: 'a[bot]' } }]));
    expect(main(ARGS)).toBe(0);
    expect(write).toHaveBeenCalledWith(
      `shyden-labs/demo v0.3.0-rc.1 (${SHA.slice(0, 12)}): ${SIGNOFF_CONTEXT} is success, posted by a[bot].\n`,
    );
    write.mockRestore();
  });

  it('fails when the read-back shows a person posted it, since the gate accepts only the App', () => {
    gh.mockReturnValueOnce(SHA);
    gh.mockReturnValueOnce('');
    gh.mockReturnValueOnce(JSON.stringify([{ context: SIGNOFF_CONTEXT, state: 'success', creator: { login: 'ShydenMcM' } }]));
    expect(() => main(ARGS, say)).toThrow('posted by ShydenMcM, not an App');
  });

  it('fails when the read-back has no sign-off status at all', () => {
    gh.mockReturnValueOnce(SHA);
    gh.mockReturnValueOnce('');
    gh.mockReturnValueOnce(JSON.stringify([{ context: 'other', state: 'success', creator: { login: 'x[bot]' } }]));
    expect(() => main(ARGS, say)).toThrow(`no ${SIGNOFF_CONTEXT} status on ${SHA}`);
  });

  it("reads the newest status, which GitHub lists first, so an older success can't stand in for a newer one", () => {
    gh.mockReturnValueOnce(SHA);
    gh.mockReturnValueOnce('');
    gh.mockReturnValueOnce(
      JSON.stringify([
        { context: SIGNOFF_CONTEXT, state: 'failure', creator: { login: 'shyden-labs-demo[bot]' } },
        { context: SIGNOFF_CONTEXT, state: 'success', creator: { login: 'shyden-labs-demo[bot]' } },
      ]),
    );
    expect(() => main(ARGS, say)).toThrow('reads failure, not success');
  });

  it("refuses a tag gh resolves to something that isn't a commit SHA", () => {
    gh.mockReturnValueOnce('null\n');
    expect(() => main(ARGS, say)).toThrow('v0.3.0-rc.1 names no commit');
    expect(gh).toHaveBeenCalledTimes(1);
  });
});
