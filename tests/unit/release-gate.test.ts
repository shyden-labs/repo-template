import { describe, it, expect, vi, beforeEach } from 'vitest';
import { execFileSync } from 'node:child_process';
import {
  USAGE,
  candidateAfter,
  entryGate,
  isReleaseBranch,
  main,
  prodGate,
  releaseGate,
  rollbackTarget,
  type GateInput,
  type GhApi,
} from '../../scripts/release-gate.ts';

/**
 * The release gate (shyden-labs/repo-template#318): before a release is staged, the tag's commit must be on
 * `main` (or head a `hotfix/v*` branch), every required check must have passed on the pull request it was
 * merged from (a squash merge's own commit carries none, measured 2026-12-10), and Shyden's device sign-off
 * must be posted on the commit by the project's App.
 */
vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }));
vi.mock('../../scripts/tools.ts', () => ({ toolPath: (name: string) => `/fixed/${name}` }));
const gh = vi.mocked(execFileSync);

const REPO = 'shyden-labs/demo';
const SHA = '5346bba02150142cf14104dd2ea9a6c784ccc2f7';
const HEAD = '88aae88a78437878b77e98dfe7c7e1eea5110c01';
const CTX = 'release / device-sign-off';
const APP = 'demo-agent[bot]';
const INPUT: GateInput = { repo: REPO, sha: SHA, signoffContext: CTX, signoffApp: APP };

type Answers = Record<string, unknown>;

/** A GitHub where the commit passes every rule; each test changes one answer. */
function passing(): Answers {
  return {
    [`repos/${REPO}/compare/main...${SHA}`]: { status: 'identical' },
    [`repos/${REPO}/commits/${SHA}/branches-where-head`]: [{ name: 'main' }],
    [`repos/${REPO}/commits/${SHA}/pulls`]: [
      { number: 7, merged_at: '2026-12-10T10:35:01Z', merge_commit_sha: SHA, head: { sha: HEAD }, base: { ref: 'main' } },
    ],
    [`repos/${REPO}/rules/branches/main`]: [
      { type: 'pull_request', parameters: {} },
      {
        type: 'required_status_checks',
        parameters: { required_status_checks: [{ context: 'checks / verify' }, { context: 'codecov/patch' }] },
      },
    ],
    [`repos/${REPO}/commits/${HEAD}/check-runs?per_page=100`]: {
      check_runs: [{ id: 1, name: 'checks / verify', conclusion: 'success', completed_at: '2026-12-10T10:00:00Z' }],
    },
    [`repos/${REPO}/commits/${HEAD}/statuses`]: [{ context: 'codecov/patch', state: 'success', creator: { login: 'codecov[bot]' } }],
    [`repos/${REPO}/commits/${SHA}/statuses`]: [{ context: CTX, state: 'success', creator: { login: APP } }],
  };
}

/** The answers with main's ruleset taken away, so a test proves it is never read. */
function withoutRules(answers: Answers): Answers {
  return Object.fromEntries(Object.entries(answers).filter(([path]) => path !== `repos/${REPO}/rules/branches/main`));
}

function apiFrom(answers: Answers): GhApi {
  return (path) => {
    if (!(path in answers)) throw new Error(`unexpected gh api call: ${path}`);
    return answers[path];
  };
}

/** gh answers with --slurp: every page in one array. */
function answerAsGh(answers: Answers): void {
  gh.mockImplementation((_file, args) => {
    const path = (args as string[]).at(-1) ?? '';
    const answer = answers[path];
    if (answer === undefined) throw new Error(`unexpected gh api call: ${path}`);
    return JSON.stringify([answer]);
  });
}

const gate = (answers: Answers, input: GateInput = INPUT): string[] => releaseGate(input, apiFrom(answers));

describe('isReleaseBranch', () => {
  it.each(['main', 'hotfix/v0.4.1', 'hotfix/v10.20.30'])('accepts %s', (name) => {
    expect(isReleaseBranch(name)).toBe(true);
  });

  it.each(['mainline', 'feature/main', 'hotfix/vanity', 'hotfix/v0.4', 'hotfix/v0.4.1-rc.1', 'hotfix/v0.4.1/x', 'x/hotfix/v0.4.1', ''])(
    'refuses %j',
    (name) => {
      expect(isReleaseBranch(name)).toBe(false);
    },
  );
});

describe('releaseGate', () => {
  it('passes a commit on main with every required check green and the App sign-off', () => {
    expect(gate(passing())).toEqual([]);
  });

  it('accepts a commit behind the head of main', () => {
    const answers = passing();
    answers[`repos/${REPO}/compare/main...${SHA}`] = { status: 'behind' };
    expect(gate(answers)).toEqual([]);
  });

  it('refuses a commit not on main or a hotfix branch', () => {
    const answers = passing();
    answers[`repos/${REPO}/compare/main...${SHA}`] = { status: 'diverged' };
    answers[`repos/${REPO}/commits/${SHA}/branches-where-head`] = [{ name: 'stray' }];
    expect(gate(answers)).toEqual(['5346bba02150 is not on main or a hotfix/vX.Y.Z branch']);
  });

  it('accepts a commit at the head of a hotfix/v* branch', () => {
    const answers = passing();
    answers[`repos/${REPO}/compare/main...${SHA}`] = { status: 'ahead' };
    answers[`repos/${REPO}/commits/${SHA}/branches-where-head`] = [{ name: 'hotfix/v0.4.1' }];
    expect(gate(answers)).toEqual([]);
  });

  it('refuses a branch whose name only starts like a hotfix branch', () => {
    const answers = passing();
    answers[`repos/${REPO}/compare/main...${SHA}`] = { status: 'ahead' };
    answers[`repos/${REPO}/commits/${SHA}/branches-where-head`] = [{ name: 'hotfix/vanity' }, { name: 'hotfix/v0.4.1-extra' }];
    expect(gate(answers)).toEqual(['5346bba02150 is not on main or a hotfix/vX.Y.Z branch']);
  });

  it('refuses a commit merged into a branch other than main or a hotfix branch', () => {
    const answers = passing();
    answers[`repos/${REPO}/commits/${SHA}/pulls`] = [
      { number: 7, merged_at: '2026-12-10T10:35:01Z', merge_commit_sha: SHA, head: { sha: HEAD }, base: { ref: 'feature/x' } },
    ];
    expect(gate(answers)).toEqual(['5346bba02150 was merged into feature/x, not main or a hotfix/vX.Y.Z branch']);
  });

  it('accepts a commit merged into a hotfix/vX.Y.Z branch', () => {
    const answers = passing();
    answers[`repos/${REPO}/compare/main...${SHA}`] = { status: 'ahead' };
    answers[`repos/${REPO}/commits/${SHA}/branches-where-head`] = [{ name: 'hotfix/v0.4.1' }];
    answers[`repos/${REPO}/commits/${SHA}/pulls`] = [
      { number: 7, merged_at: '2026-12-10T10:35:01Z', merge_commit_sha: SHA, head: { sha: HEAD }, base: { ref: 'hotfix/v0.4.1' } },
    ];
    expect(gate(answers)).toEqual([]);
  });

  it('names a commit that came from no merged pull request', () => {
    const answers = passing();
    answers[`repos/${REPO}/commits/${SHA}/pulls`] = [
      { number: 8, merged_at: null, merge_commit_sha: SHA, head: { sha: HEAD }, base: { ref: 'main' } },
      { number: 9, merged_at: '2026-12-10T10:35:01Z', merge_commit_sha: HEAD, head: { sha: HEAD }, base: { ref: 'main' } },
    ];
    expect(gate(answers)).toEqual(['5346bba02150 came from no merged pull request']);
  });

  it("reads required checks on the merged pull request's head, not the commit", () => {
    const answers = passing();
    answers[`repos/${REPO}/commits/${HEAD}/check-runs?per_page=100`] = { check_runs: [] };
    expect(gate(answers)).toEqual(['checks / verify: never ran on 88aae88a7843']);
  });

  it('names a required check that never ran', () => {
    const answers = passing();
    answers[`repos/${REPO}/commits/${HEAD}/statuses`] = [];
    expect(gate(answers)).toEqual(['codecov/patch: never ran on 88aae88a7843']);
  });

  it('names a skipped required check', () => {
    const answers = passing();
    answers[`repos/${REPO}/commits/${HEAD}/check-runs?per_page=100`] = {
      check_runs: [{ id: 1, name: 'checks / verify', conclusion: 'skipped', completed_at: '2026-12-10T10:00:00Z' }],
    };
    expect(gate(answers)).toEqual(['checks / verify: skipped']);
  });

  it('names a required status that is not success', () => {
    const answers = passing();
    answers[`repos/${REPO}/commits/${HEAD}/statuses`] = [
      { context: 'codecov/patch', state: 'failure', creator: { login: 'codecov[bot]' } },
      { context: 'codecov/patch', state: 'success', creator: { login: 'codecov[bot]' } },
    ];
    expect(gate(answers)).toEqual(['codecov/patch: failure']);
  });

  it('takes the newest run of each check: a green re-run passes', () => {
    const answers = passing();
    answers[`repos/${REPO}/commits/${HEAD}/check-runs?per_page=100`] = {
      check_runs: [
        { id: 2, name: 'checks / verify', conclusion: 'success', completed_at: '2026-12-10T11:00:00Z' },
        { id: 1, name: 'checks / verify', conclusion: 'failure', completed_at: '2026-12-10T10:00:00Z' },
      ],
    };
    expect(gate(answers)).toEqual([]);
  });

  it('takes the newest run of each check: a red re-run fails', () => {
    const answers = passing();
    answers[`repos/${REPO}/commits/${HEAD}/check-runs?per_page=100`] = {
      check_runs: [
        { id: 1, name: 'checks / verify', conclusion: 'success', completed_at: '2026-12-10T10:00:00Z' },
        { id: 2, name: 'checks / verify', conclusion: 'failure', completed_at: '2026-12-10T11:00:00Z' },
      ],
    };
    expect(gate(answers)).toEqual(['checks / verify: failure']);
  });

  it('breaks a tie in completion time by the later run id', () => {
    const answers = passing();
    answers[`repos/${REPO}/commits/${HEAD}/check-runs?per_page=100`] = {
      check_runs: [
        { id: 3, name: 'checks / verify', conclusion: 'failure', completed_at: '2026-12-10T10:00:00Z' },
        { id: 2, name: 'checks / verify', conclusion: 'success', completed_at: '2026-12-10T10:00:00Z' },
      ],
    };
    expect(gate(answers)).toEqual(['checks / verify: failure']);
  });

  it('takes a re-run still going over a finished run', () => {
    const answers = passing();
    answers[`repos/${REPO}/commits/${HEAD}/check-runs?per_page=100`] = {
      check_runs: [
        { id: 1, name: 'checks / verify', conclusion: 'success', completed_at: '2026-12-10T10:00:00Z' },
        { id: 2, name: 'checks / verify', conclusion: null, completed_at: null },
      ],
    };
    expect(gate(answers)).toEqual(['checks / verify: not finished']);
  });

  it('breaks a tie in completion time by the later run id, whichever comes first', () => {
    const answers = passing();
    answers[`repos/${REPO}/commits/${HEAD}/check-runs?per_page=100`] = {
      check_runs: [
        { id: 2, name: 'checks / verify', conclusion: 'success', completed_at: '2026-12-10T10:00:00Z' },
        { id: 3, name: 'checks / verify', conclusion: 'failure', completed_at: '2026-12-10T10:00:00Z' },
      ],
    };
    expect(gate(answers)).toEqual(['checks / verify: failure']);
  });

  it('names a finished check with no conclusion', () => {
    const answers = passing();
    answers[`repos/${REPO}/commits/${HEAD}/check-runs?per_page=100`] = {
      check_runs: [{ id: 1, name: 'checks / verify', conclusion: null, completed_at: '2026-12-10T10:00:00Z' }],
    };
    expect(gate(answers)).toEqual(['checks / verify: no conclusion']);
  });

  it('names a check still running', () => {
    const answers = passing();
    answers[`repos/${REPO}/commits/${HEAD}/check-runs?per_page=100`] = {
      check_runs: [{ id: 1, name: 'checks / verify', conclusion: null, completed_at: null }],
    };
    expect(gate(answers)).toEqual(['checks / verify: not finished']);
  });

  it('uses the named required checks instead of main rules', () => {
    const answers = withoutRules(passing());
    expect(gate(answers, { ...INPUT, requiredChecks: ['checks / verify'] })).toEqual([]);
  });

  it('refuses an empty required-checks list', () => {
    expect(gate(passing(), { ...INPUT, requiredChecks: [] })).toEqual(['no required checks named']);
  });

  it('refuses a required-checks rule that names no checks', () => {
    const answers = passing();
    answers[`repos/${REPO}/rules/branches/main`] = [{ type: 'required_status_checks' }];
    expect(gate(answers)).toEqual(['no required checks named']);
  });

  it('refuses when main has no required checks', () => {
    const answers = passing();
    answers[`repos/${REPO}/rules/branches/main`] = [{ type: 'pull_request', parameters: {} }];
    expect(gate(answers)).toEqual(['no required checks named']);
  });

  it('names a missing sign-off', () => {
    const answers = passing();
    answers[`repos/${REPO}/commits/${SHA}/statuses`] = [];
    expect(gate(answers)).toEqual([`no ${CTX} status on 5346bba02150`]);
  });

  it('names a sign-off that is not success', () => {
    const answers = passing();
    answers[`repos/${REPO}/commits/${SHA}/statuses`] = [{ context: CTX, state: 'pending', creator: { login: APP } }];
    expect(gate(answers)).toEqual([`${CTX} reads pending`]);
  });

  it('refuses a sign-off from anyone but the named App', () => {
    const answers = passing();
    answers[`repos/${REPO}/commits/${SHA}/statuses`] = [{ context: CTX, state: 'success', creator: { login: 'ShydenMcM' } }];
    expect(gate(answers)).toEqual([`${CTX} was posted by ShydenMcM, not ${APP}`]);
  });

  it('refuses a sign-off whose poster GitHub no longer names', () => {
    const answers = passing();
    answers[`repos/${REPO}/commits/${SHA}/statuses`] = [{ context: CTX, state: 'success', creator: null }];
    expect(gate(answers)).toEqual([`${CTX} was posted by unknown, not ${APP}`]);
  });

  it('reads only the newest sign-off', () => {
    const answers = passing();
    answers[`repos/${REPO}/commits/${SHA}/statuses`] = [
      { context: CTX, state: 'failure', creator: { login: APP } },
      { context: CTX, state: 'success', creator: { login: APP } },
    ];
    expect(gate(answers)).toEqual([`${CTX} reads failure`]);
  });

  it('reports every failure, not only the first', () => {
    const answers = passing();
    answers[`repos/${REPO}/commits/${HEAD}/statuses`] = [];
    answers[`repos/${REPO}/commits/${SHA}/statuses`] = [];
    expect(gate(answers)).toEqual(['codecov/patch: never ran on 88aae88a7843', `no ${CTX} status on 5346bba02150`]);
  });
});

describe('main', () => {
  let out: string[];
  beforeEach(() => {
    out = [];
    gh.mockReset();
  });
  const say = (line: string): void => void out.push(line);
  const ARGS = [REPO, SHA, '--signoff-context', CTX, '--signoff-app', APP];

  it.each([
    ['no arguments', []],
    ['a repository without its owner', ['demo', SHA, '--signoff-context', CTX, '--signoff-app', APP]],
    ['a short SHA', [REPO, '5346bba', '--signoff-context', CTX, '--signoff-app', APP]],
    ['no sign-off app', [REPO, SHA, '--signoff-context', CTX]],
    ['no sign-off context', [REPO, SHA, '--signoff-app', APP]],
    ['an unknown flag', [...ARGS, '--required', 'x']],
  ])('refuses %s, naming the usage, and calls nothing', (_case, args) => {
    expect(() => main(args, say)).toThrow(USAGE);
    expect(gh).not.toHaveBeenCalled();
  });

  it('asks gh for every page of each path', () => {
    answerAsGh(passing());
    main(ARGS, say);
    for (const [file, args] of gh.mock.calls) {
      expect(file).toBe('/fixed/gh');
      expect((args as string[]).slice(0, 3)).toEqual(['api', '--paginate', '--slurp']);
    }
  });

  it('merges pages of check runs and of lists', () => {
    const answers = passing();
    gh.mockImplementation((_file, args) => {
      const path = (args as string[]).at(-1) ?? '';
      if (path.endsWith('check-runs?per_page=100')) {
        return JSON.stringify([
          { check_runs: [] },
          { check_runs: [{ id: 1, name: 'checks / verify', conclusion: 'success', completed_at: '2026-12-10T10:00:00Z' }] },
        ]);
      }
      if (path.endsWith(`${SHA}/statuses`)) return JSON.stringify([[], [{ context: CTX, state: 'success', creator: { login: APP } }]]);
      return JSON.stringify([answers[path]]);
    });
    expect(main(ARGS, say)).toBe(0);
  });

  it('prints the pass line and returns 0', () => {
    answerAsGh(passing());
    expect(main(ARGS, say)).toBe(0);
    expect(out).toEqual(['release gate: passed on 5346bba02150']);
  });

  it('writes to stdout when no writer is given', () => {
    const write = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    answerAsGh(passing());
    expect(main(ARGS)).toBe(0);
    expect(write).toHaveBeenCalledWith('release gate: passed on 5346bba02150\n');
    write.mockRestore();
  });

  it('prints each failure as an error annotation and returns 1', () => {
    const answers = passing();
    answers[`repos/${REPO}/commits/${SHA}/statuses`] = [];
    answerAsGh(answers);
    expect(main(ARGS, say)).toBe(1);
    expect(out).toEqual([`::error title=release gate::no ${CTX} status on 5346bba02150`]);
  });

  it('takes a comma-separated required-checks list', () => {
    const answers = withoutRules(passing());
    answerAsGh(answers);
    expect(main([...ARGS, '--required-checks', 'checks / verify, codecov/patch'], say)).toBe(0);
  });
});

describe('prodGate', () => {
  const BLOCKING = `repos/${REPO}/issues?labels=blocking&state=open&per_page=100`;
  const DEPLOYMENTS = `repos/${REPO}/deployments?sha=${SHA}&environment=test&per_page=100`;
  const statusesOf = (id: number) => `repos/${REPO}/deployments/${id}/statuses?per_page=100`;
  const DEPLOYED = '2026-12-12T09:00:00Z';
  const HOUR = 3_600_000;
  /** 24 hours to the millisecond after the TEST deployment succeeded. */
  const NOW = Date.parse(DEPLOYED) + 24 * HOUR;

  /** A GitHub where the commit passes the PROD gate: released, soaked 24 h on TEST, nothing blocking. */
  function prodPassing(): Answers {
    return {
      ...passing(),
      [BLOCKING]: [],
      [DEPLOYMENTS]: [{ id: 5 }],
      [statusesOf(5)]: [
        { state: 'success', created_at: DEPLOYED },
        { state: 'in_progress', created_at: '2026-12-12T08:58:00Z' },
      ],
    };
  }

  const prod = (answers: Answers, now = NOW): string[] => prodGate(INPUT, apiFrom(answers), now);

  /** The passing answers with the TEST deployments listed under another environment's path instead. */
  function movedTo(path: string): Answers {
    const { [DEPLOYMENTS]: deployments, ...rest } = prodPassing();
    return { ...rest, [path]: deployments };
  }

  it('passes a release 24 hours after its TEST deployment succeeded, with no blocking issue open', () => {
    expect(prod(prodPassing())).toEqual([]);
  });

  it('refuses before 24 hours have passed, naming the hours so far', () => {
    expect(prod(prodPassing(), NOW - 1)).toEqual(['5346bba02150 has soaked on TEST for 23 h; PROD needs 24 h']);
  });

  it("says 0 h, never a negative count, when the deployment is stamped after this runner's clock", () => {
    expect(prod(prodPassing(), Date.parse(DEPLOYED) - 30_000)).toEqual(['5346bba02150 has soaked on TEST for 0 h; PROD needs 24 h']);
  });

  // A candidate put back on TEST after a hotfix starts its 24 hours again (design, Releases step 8).
  it('counts from the newest successful TEST deployment of the commit', () => {
    const answers = prodPassing();
    answers[DEPLOYMENTS] = [{ id: 6 }, { id: 5 }];
    answers[statusesOf(6)] = [{ state: 'success', created_at: new Date(NOW - 2 * HOUR).toISOString() }];
    answers[statusesOf(5)] = [{ state: 'success', created_at: new Date(NOW - 30 * HOUR).toISOString() }];
    expect(prod(answers)).toEqual(['5346bba02150 has soaked on TEST for 2 h; PROD needs 24 h']);
  });

  it('refuses a commit with no successful TEST deployment', () => {
    const answers = prodPassing();
    answers[statusesOf(5)] = [{ state: 'failure', created_at: DEPLOYED }];
    expect(prod(answers)).toEqual(['5346bba02150 has no successful TEST deployment']);
  });

  it('refuses a commit never deployed to TEST', () => {
    expect(prod({ ...prodPassing(), [DEPLOYMENTS]: [] })).toEqual(['5346bba02150 has no successful TEST deployment']);
  });

  it('refuses while a blocking issue is open, naming it', () => {
    expect(prod({ ...prodPassing(), [BLOCKING]: [{ number: 12, title: 'Sign-in fails' }] })).toEqual([
      'blocking issue 12 is open: Sign-in fails',
    ]);
  });

  it('does not count a pull request labelled blocking as an issue', () => {
    const pull = { number: 13, title: 'Fix sign-in', pull_request: { url: `https://api.github.com/repos/${REPO}/pulls/13` } };
    expect(prod({ ...prodPassing(), [BLOCKING]: [pull] })).toEqual([]);
  });

  it('passes when the tag it is given points at the gated commit', () => {
    const answers: Answers = { ...prodPassing(), [`repos/${REPO}/commits/v1.2.3`]: { sha: SHA } };
    expect(prodGate({ ...INPUT, tag: 'v1.2.3' }, apiFrom(answers), NOW)).toEqual([]);
  });

  it('refuses a tag that points at another commit, naming both', () => {
    const answers: Answers = { ...prodPassing(), [`repos/${REPO}/commits/v1.2.3`]: { sha: HEAD } };
    expect(prodGate({ ...INPUT, tag: 'v1.2.3' }, apiFrom(answers), NOW)).toEqual([
      'tag v1.2.3 points at 88aae88a7843, not the gated commit 5346bba02150',
    ]);
  });

  it('reads the soak from the TEST environment it is given', () => {
    const FIXTURE = `repos/${REPO}/deployments?sha=${SHA}&environment=self-test-fixture-test&per_page=100`;
    const answers = movedTo(FIXTURE);
    expect(prodGate({ ...INPUT, testEnvironment: 'self-test-fixture-test' }, apiFrom(answers), NOW)).toEqual([]);
  });

  describe('main --prod', () => {
    let out: string[];
    const say = (line: string): void => void out.push(line);
    const ARGS = [REPO, SHA, '--signoff-context', CTX, '--signoff-app', APP, '--prod'];
    beforeEach(() => {
      out = [];
      gh.mockReset();
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(NOW);
      return () => void vi.useRealTimers();
    });

    it('runs the PROD gate, naming each failure as the prod gate', () => {
      answerAsGh(prodPassing());
      vi.setSystemTime(Date.parse(DEPLOYED) + 3 * HOUR);
      expect(main(ARGS, say)).toBe(1);
      expect(out).toEqual(['::error title=prod gate::5346bba02150 has soaked on TEST for 3 h; PROD needs 24 h']);
    });

    it('passes, saying so', () => {
      answerAsGh(prodPassing());
      expect(main(ARGS, say)).toBe(0);
      expect(out).toEqual(['prod gate: passed on 5346bba02150']);
    });

    it('takes the TEST environment from --test-environment', () => {
      answerAsGh(movedTo(`repos/${REPO}/deployments?sha=${SHA}&environment=fixture&per_page=100`));
      expect(main([...ARGS, '--test-environment', 'fixture'], say)).toBe(0);
    });

    it('takes the tag from --tag', () => {
      answerAsGh({ ...prodPassing(), [`repos/${REPO}/commits/v1.2.3`]: { sha: HEAD } });
      expect(main([...ARGS, '--tag', 'v1.2.3'], say)).toBe(1);
      expect(out).toEqual(['::error title=prod gate::tag v1.2.3 points at 88aae88a7843, not the gated commit 5346bba02150']);
    });

    it('refuses --tag without a name, calling nothing', () => {
      expect(() => main([...ARGS, '--tag', ' '], say)).toThrow(USAGE);
      expect(gh).not.toHaveBeenCalled();
    });

    it('refuses --test-environment without a name, calling nothing', () => {
      expect(() => main([...ARGS, '--test-environment'], say)).toThrow(USAGE);
      expect(() => main([...ARGS, '--test-environment', ' '], say)).toThrow(USAGE);
      expect(gh).not.toHaveBeenCalled();
    });
  });

  it('keeps every reason the release gate gives, then the soak, then the blocking issues', () => {
    const answers: Answers = { ...prodPassing(), [BLOCKING]: [{ number: 12, title: 'Sign-in fails' }] };
    answers[`repos/${REPO}/commits/${SHA}/statuses`] = [];
    expect(prod(answers, NOW - HOUR)).toEqual([
      `no ${CTX} status on 5346bba02150`,
      '5346bba02150 has soaked on TEST for 23 h; PROD needs 24 h',
      'blocking issue 12 is open: Sign-in fails',
    ]);
  });
});

describe('rollbackTarget', () => {
  const LATEST = `repos/${REPO}/releases/latest`;

  it('returns the tag of the release marked latest', () => {
    expect(rollbackTarget(REPO, apiFrom({ [LATEST]: { tag_name: 'v0.2.0' } }))).toBe('v0.2.0');
  });

  it('refuses when no release is live yet, naming it', () => {
    const api: GhApi = () => {
      throw new Error('gh: Not Found (HTTP 404)');
    };
    expect(() => rollbackTarget(REPO, api)).toThrow('no live release to roll back to');
  });

  it('passes on any other failure unchanged', () => {
    const api: GhApi = () => {
      throw new Error('gh: Bad credentials (HTTP 401)');
    };
    expect(() => rollbackTarget(REPO, api)).toThrow('gh: Bad credentials (HTTP 401)');
  });

  it('prints the tag from the command line', () => {
    const out: string[] = [];
    gh.mockReset();
    answerAsGh({ [LATEST]: { tag_name: 'v0.2.0' } });
    expect(main([REPO, '--rollback-target'], (line) => void out.push(line))).toBe(0);
    expect(out).toEqual(['v0.2.0']);
  });

  it('refuses a repository without its owner, calling nothing', () => {
    gh.mockReset();
    expect(() => main(['demo', '--rollback-target'], () => undefined)).toThrow(USAGE);
    expect(gh).not.toHaveBeenCalled();
  });
});

/**
 * The entry gate (shyden-labs/repo-template#313): a web project's tag starts its release only from a commit on
 * `main` (or the head of a `hotfix/vX.Y.Z` branch) whose required checks passed. Shyden's device sign-off comes
 * later, on TEST, so the entry gate never asks for it.
 */
describe('entryGate', () => {
  const ENTRY = { repo: REPO, sha: SHA };
  /** The sign-off status taken away, so a test proves the entry gate never reads it. */
  const withoutSignoff = (answers: Answers): Answers =>
    Object.fromEntries(Object.entries(answers).filter(([path]) => path !== `repos/${REPO}/commits/${SHA}/statuses`));

  it('passes a commit on main whose required checks passed, without reading the sign-off', () => {
    expect(entryGate(ENTRY, apiFrom(withoutSignoff(passing())))).toEqual([]);
  });

  it('refuses a commit on no release branch', () => {
    const answers = withoutSignoff(passing());
    answers[`repos/${REPO}/compare/main...${SHA}`] = { status: 'diverged' };
    answers[`repos/${REPO}/commits/${SHA}/branches-where-head`] = [{ name: 'stray' }];
    expect(entryGate(ENTRY, apiFrom(answers))).toEqual(['5346bba02150 is not on main or a hotfix/vX.Y.Z branch']);
  });

  it('refuses a commit whose required check failed', () => {
    const answers = withoutSignoff(passing());
    answers[`repos/${REPO}/commits/${HEAD}/check-runs?per_page=100`] = {
      check_runs: [{ id: 1, name: 'checks / verify', conclusion: 'failure', completed_at: '2026-12-10T10:00:00Z' }],
    };
    expect(entryGate(ENTRY, apiFrom(answers))).toHaveLength(1);
  });

  it('takes the required checks it is given instead of the ruleset', () => {
    const answers = withoutRules(withoutSignoff(passing()));
    expect(entryGate({ ...ENTRY, requiredChecks: ['checks / verify'] }, apiFrom(answers))).toEqual([]);
  });

  describe('main --entry', () => {
    let out: string[];
    beforeEach(() => {
      out = [];
      gh.mockReset();
    });
    const say = (line: string): void => void out.push(line);

    it('passes, saying so', () => {
      answerAsGh(withoutSignoff(passing()));
      expect(main([REPO, SHA, '--entry'], say)).toBe(0);
      expect(out).toEqual(['entry gate: passed on 5346bba02150']);
    });

    it('fails, naming each reason', () => {
      const answers = withoutSignoff(passing());
      answers[`repos/${REPO}/compare/main...${SHA}`] = { status: 'diverged' };
      answers[`repos/${REPO}/commits/${SHA}/branches-where-head`] = [];
      answerAsGh(answers);
      expect(main([REPO, SHA, '--entry'], say)).toBe(1);
      expect(out).toEqual(['::error title=entry gate::5346bba02150 is not on main or a hotfix/vX.Y.Z branch']);
    });

    it('takes --required-checks', () => {
      answerAsGh(withoutRules(withoutSignoff(passing())));
      expect(main([REPO, SHA, '--entry', '--required-checks', 'checks / verify'], say)).toBe(0);
    });

    it.each([
      ['--prod', [REPO, SHA, '--entry', '--prod']],
      ['a sign-off context', [REPO, SHA, '--entry', '--signoff-context', CTX]],
      ['a sign-off app', [REPO, SHA, '--entry', '--signoff-app', APP]],
      ['a tag', [REPO, SHA, '--entry', '--tag', 'v0.1.0']],
      ['a test environment', [REPO, SHA, '--entry', '--test-environment', 'test']],
    ])('refuses --entry with %s, naming the usage, and calls nothing', (_case, args) => {
      expect(() => main(args, say)).toThrow(USAGE);
      expect(gh).not.toHaveBeenCalled();
    });
  });
});

/**
 * The candidate a hotfix replaced (shyden-labs/repo-template#313; design, Releases step 8): once the hotfix is
 * live, the newest pre-release above it goes back on TEST and its soak starts again.
 */
describe('candidateAfter', () => {
  const RELEASES = `repos/${REPO}/releases?per_page=100`;
  const release = (tag: string, prerelease: boolean, draft = false) => ({ tag_name: tag, prerelease, draft });
  const after = (tag: string, releases: unknown[]): string => candidateAfter(REPO, tag, apiFrom({ [RELEASES]: releases }));

  it('picks the newest pre-release above the hotfix', () => {
    const releases = [release('v0.4.0', true), release('v0.3.0', true), release('v0.2.1', false), release('v0.2.0', false)];
    expect(after('v0.2.1', releases)).toBe('v0.4.0');
  });

  it('ignores drafts and pre-releases at or below the tag', () => {
    const releases = [release('v0.5.0', true, true), release('v0.3.0', true), release('v0.2.1', true), release('v0.2.1-rc', true)];
    expect(after('v0.2.1', releases)).toBe('v0.3.0');
  });

  it('never names the promoted tag itself, even while it is still marked a pre-release', () => {
    expect(after('v0.2.1', [release('v0.2.1', true), release('v0.2.0', true)])).toBe('');
  });

  it('ignores full releases above the tag', () => {
    expect(after('v0.2.1', [release('v0.3.0', false)])).toBe('');
  });

  it('answers empty when nothing is newer', () => {
    expect(after('v0.2.1', [release('v0.2.1', false), release('v0.2.0', false)])).toBe('');
  });

  it('orders by version, not by text', () => {
    const releases = [release('v0.9.1', true), release('v0.10.0', true), release('v1.0.0', true), release('v0.11.0', true)];
    expect(after('v0.9.0', [releases[0], releases[1]])).toBe('v0.10.0');
    expect(after('v0.9.0', releases)).toBe('v1.0.0');
  });

  it('refuses a tag that is not vX.Y.Z, naming the usage, and reads nothing', () => {
    const api = vi.fn<GhApi>();
    expect(() => candidateAfter(REPO, 'v0.2', api)).toThrow(USAGE);
    expect(api).not.toHaveBeenCalled();
  });

  it('compares the minor and the patch when the major is equal', () => {
    expect(after('v1.2.3', [release('v1.2.4', true), release('v1.3.0', true), release('v1.2.2', true)])).toBe('v1.3.0');
  });

  describe('main --candidate-after', () => {
    let out: string[];
    beforeEach(() => {
      out = [];
      gh.mockReset();
    });
    const say = (line: string): void => void out.push(line);

    it('prints the candidate', () => {
      answerAsGh({ [RELEASES]: [release('v0.4.0', true)] });
      expect(main([REPO, '--candidate-after', 'v0.2.1'], say)).toBe(0);
      expect(out).toEqual(['v0.4.0']);
    });

    it('prints an empty line when there is none', () => {
      answerAsGh({ [RELEASES]: [] });
      expect(main([REPO, '--candidate-after', 'v0.2.1'], say)).toBe(0);
      expect(out).toEqual(['']);
    });

    it.each([
      ['a tag that is not vX.Y.Z', [REPO, '--candidate-after', 'v0.2']],
      ['a pre-release tag', [REPO, '--candidate-after', 'v0.2.1-rc.1']],
      ['no tag', [REPO, '--candidate-after']],
      ['a repository without its owner', ['demo', '--candidate-after', 'v0.2.1']],
    ])('refuses %s, naming the usage, and calls nothing', (_case, args) => {
      expect(() => main(args, say)).toThrow(USAGE);
      expect(gh).not.toHaveBeenCalled();
    });
  });
});
