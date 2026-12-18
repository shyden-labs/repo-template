import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { execFileSync } from 'node:child_process';
import { USAGE, WAIT_CEILING_MS, POLL_MS, PAGE_SIZE, main, waitForJobs } from '../../scripts/run-jobs.ts';

/**
 * The self-test's asserts read each job's conclusion only once GitHub reports it
 * (shyden-labs/repo-template#367: run 50094255391 read a finished job as 'none' 12 s after it ended).
 */
vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }));
vi.mock('../../scripts/tools.ts', () => ({ toolPath: (name: string) => `/fixed/${name}` }));
const gh = vi.mocked(execFileSync);

const ARGS = ['shyden-labs/demo', '50094255391', '2', 'promote-rollback / rollback', 'promote-pass / rollback'];
const done = (name: string, conclusion: string) => ({ name, status: 'completed', conclusion });
const running = (name: string) => ({ name, status: 'in_progress', conclusion: null });
const page = (...jobs: object[]) => jobs.map((job) => JSON.stringify(job)).join('\n');

describe('main', () => {
  let out: string[];
  let slept: number[];
  beforeEach(() => {
    out = [];
    slept = [];
    gh.mockReset();
  });
  const say = (text: string): void => {
    out.push(...text.split('\n').filter((line) => line !== ''));
  };
  const sleep = (ms: number): Promise<void> => {
    slept.push(ms);
    return Promise.resolve();
  };

  it.each([
    ['no arguments', []],
    ['no job named', ARGS.slice(0, 3)],
    ['a repository without its owner', ['demo', ...ARGS.slice(1)]],
    ['a run id that is not a number', ['shyden-labs/demo', 'latest', ...ARGS.slice(2)]],
    ['an attempt that is not a number', ['shyden-labs/demo', '50094255391', 'one', ...ARGS.slice(3)]],
    ['an empty job name', ['shyden-labs/demo', '50094255391', '2', ' ']],
  ])('refuses %s, naming the usage, and calls nothing', async (_case, args) => {
    await expect(main(args, say, sleep)).rejects.toThrow(USAGE);
    expect(gh).not.toHaveBeenCalled();
  });

  // `gh api --paginate` follows GitHub's `Link: rel="next"` URLs, which answered HTTP 502 on every re-run attempt
  // of run 50255658580 while the same pages asked for one by one answered 200 (shyden-labs/repo-template#392).
  const pageCall = (k: number) => [
    '/fixed/gh',
    ['api', `repos/shyden-labs/demo/actions/runs/50094255391/attempts/2/jobs?per_page=${PAGE_SIZE}&page=${k}`, '--jq', '.jobs[] | tojson'],
    { encoding: 'utf8' },
  ];

  it("reads the run attempt's jobs page by page, never through --paginate, as a line each", async () => {
    gh.mockReturnValue(page(done('x / promote-rollback / rollback', 'success'), done('promote-pass / rollback', 'skipped')));
    expect(await main(ARGS, say, sleep)).toBe(0);
    expect(gh.mock.calls).toEqual([pageCall(1)]);
    expect(out.map((line) => (JSON.parse(line) as { name: string }).name)).toEqual([
      'x / promote-rollback / rollback',
      'promote-pass / rollback',
    ]);
  });

  it('reads the next page while a page is full, and stops at the first short one', async () => {
    const full = Array.from({ length: PAGE_SIZE }, (_, i) => done(`fixture-${i}`, 'success'));
    gh.mockReturnValueOnce(page(...full)).mockReturnValueOnce(
      page(done('promote-rollback / rollback', 'success'), done('promote-pass / rollback', 'skipped')),
    );
    expect(await main(ARGS, say, sleep)).toBe(0);
    expect(gh.mock.calls).toEqual([pageCall(1), pageCall(2)]);
    expect(out).toHaveLength(PAGE_SIZE + 2);
  });

  it('stops at an empty page after a full one', async () => {
    const full = [
      ...Array.from({ length: PAGE_SIZE - 2 }, (_, i) => done(`fixture-${i}`, 'success')),
      done('promote-rollback / rollback', 'success'),
      done('promote-pass / rollback', 'skipped'),
    ];
    gh.mockReturnValueOnce(page(...full)).mockReturnValueOnce('');
    expect(await main(ARGS, say, sleep)).toBe(0);
    expect(gh.mock.calls).toEqual([pageCall(1), pageCall(2)]);
  });

  it('fails by name when a page cannot be read', async () => {
    gh.mockImplementation(() => {
      throw new Error('gh: Server Error (HTTP 502)');
    });
    await expect(main(ARGS, say, sleep)).rejects.toThrow('gh: Server Error (HTTP 502)');
    expect(out).toEqual([]);
  });

  it('waits while a named job has no conclusion yet, then prints the jobs as they ended', async () => {
    gh.mockReturnValueOnce(page(running('promote-rollback / rollback'), done('promote-pass / rollback', 'skipped'))).mockReturnValueOnce(
      page(done('promote-rollback / rollback', 'success'), done('promote-pass / rollback', 'skipped')),
    );
    expect(await main(ARGS, say, sleep)).toBe(0);
    expect(gh).toHaveBeenCalledTimes(2);
    expect(slept).toEqual([POLL_MS]);
    expect(JSON.parse(out[0] ?? '{}')).toMatchObject({ name: 'promote-rollback / rollback', conclusion: 'success' });
  });

  it('waits for a job that is not listed yet', async () => {
    gh.mockReturnValueOnce(page(done('promote-pass / rollback', 'skipped'))).mockReturnValueOnce(
      page(done('promote-rollback / rollback', 'failure'), done('promote-pass / rollback', 'skipped')),
    );
    expect(await main(ARGS, say, sleep)).toBe(0);
    expect(slept).toEqual([POLL_MS]);
  });

  it('does not wait for a job it was not asked about', async () => {
    gh.mockReturnValue(
      page(done('promote-rollback / rollback', 'success'), done('promote-pass / rollback', 'skipped'), running('assert-promote-prod')),
    );
    expect(await main(ARGS, say, sleep)).toBe(0);
    expect(slept).toEqual([]);
  });

  it('fails at the 60 s ceiling, naming every job still without a conclusion', async () => {
    gh.mockReturnValue(page(running('promote-rollback / rollback')));
    await expect(main(ARGS, say, sleep)).rejects.toThrow(
      "after 60 s, GitHub still reports no conclusion for: 'promote-rollback / rollback', 'promote-pass / rollback'",
    );
    expect(WAIT_CEILING_MS).toBe(60_000);
    expect(slept.reduce((sum, ms) => sum + ms, 0)).toBe(WAIT_CEILING_MS);
    expect(out).toEqual([]);
  });
});

describe("main's defaults", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('writes every job to standard output in one write, a line each', async () => {
    gh.mockReset().mockReturnValue(page(done('promote-rollback / rollback', 'success'), done('promote-pass / rollback', 'skipped')));
    const write = vi.spyOn(process.stdout, 'write').mockReturnValue(true);
    expect(await main(ARGS)).toBe(0);
    expect(write).toHaveBeenCalledTimes(1);
    expect(write.mock.calls[0]?.[0]).toBe(
      `${JSON.stringify(done('promote-rollback / rollback', 'success'))}\n${JSON.stringify(done('promote-pass / rollback', 'skipped'))}\n`,
    );
  });

  it('really waits 5 s between reads', async () => {
    vi.useFakeTimers();
    gh.mockReset()
      .mockReturnValueOnce(page(running('promote-rollback / rollback'), done('promote-pass / rollback', 'skipped')))
      .mockReturnValueOnce(page(done('promote-rollback / rollback', 'success'), done('promote-pass / rollback', 'skipped')));
    const said: string[] = [];
    const run = main(ARGS, (text) => {
      said.push(text);
    });
    await vi.advanceTimersByTimeAsync(POLL_MS - 1);
    expect(gh).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(await run).toBe(0);
    expect(gh).toHaveBeenCalledTimes(2);
  });
});

describe('waitForJobs', () => {
  it('polls every 5 s', () => {
    expect(POLL_MS).toBe(5_000);
  });

  it('counts a completed job with a null conclusion as still waiting', async () => {
    const read = vi
      .fn()
      .mockReturnValueOnce([{ name: 'a', status: 'completed', conclusion: null }])
      .mockReturnValueOnce([done('a', 'cancelled')]);
    const sleep = vi.fn(() => Promise.resolve());
    expect(await waitForJobs(read, ['a'], sleep)).toEqual([done('a', 'cancelled')]);
    expect(sleep).toHaveBeenCalledTimes(1);
  });
});
