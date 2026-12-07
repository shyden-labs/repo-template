import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { auditRulesets, desiredRulesets, desiredSettings, main, type RequiredCheck, type RulesetBody } from '../../scripts/repo-setup.ts';

// `gh` is stood in: a unit test starts no process.
vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }));
vi.mock('../../scripts/tools.ts', () => ({ toolPath: (name: string) => `/fixed/${name}` }));
const gh = vi.mocked(execFileSync);

/**
 * The design's rulesets (docs/superpowers/specs/2026-12-07-ci-and-environments-design.md, "Branches and
 * rules"): `main` and `hotfix/*`, identical but for deletion; squash only; checks strict and each pinned to
 * the app that posts it; signed commits; no force push; CodeQL through the code-scanning rule; no bypass.
 */
const CHECKS: RequiredCheck[] = [
  { context: 'build', integrationId: 15368 },
  { context: 'codecov/patch', integrationId: 254 },
];

const [MAIN, HOTFIX] = desiredRulesets({ checks: CHECKS });

const rule = (body: RulesetBody, type: string) => body.rules.find((r) => r.type === type);
const types = (body: RulesetBody) => body.rules.map((r) => r.type).sort((a, b) => a.localeCompare(b));

describe('desiredRulesets', () => {
  it('gives two rulesets, main and hotfix/*', () => {
    expect(desiredRulesets({ checks: CHECKS }).map((r) => r.name)).toEqual(['main', 'hotfix']);
  });

  it('targets main by name', () => {
    expect(MAIN.conditions).toEqual({ ref_name: { include: ['refs/heads/main'], exclude: [] } });
  });

  it('targets every hotfix branch', () => {
    expect(HOTFIX.conditions).toEqual({ ref_name: { include: ['refs/heads/hotfix/*'], exclude: [] } });
  });

  it('enforces both as branch rulesets', () => {
    for (const body of [MAIN, HOTFIX]) {
      expect([body.target, body.enforcement]).toEqual(['branch', 'active']);
    }
  });

  it('lets no one past either ruleset', () => {
    expect([MAIN.bypass_actors, HOTFIX.bypass_actors]).toEqual([[], []]);
  });

  it('requires a pull request merged by squash alone', () => {
    for (const body of [MAIN, HOTFIX]) {
      expect((rule(body, 'pull_request')?.parameters as { allowed_merge_methods: string[] }).allowed_merge_methods).toEqual(['squash']);
    }
  });

  it('requires the checks strict, each pinned to its app', () => {
    for (const body of [MAIN, HOTFIX]) {
      expect(rule(body, 'required_status_checks')?.parameters).toEqual({
        strict_required_status_checks_policy: true,
        do_not_enforce_on_create: false,
        required_status_checks: [
          { context: 'build', integration_id: 15368 },
          { context: 'codecov/patch', integration_id: 254 },
        ],
      });
    }
  });

  it('forbids deleting main', () => {
    expect(rule(MAIN, 'deletion')).toEqual({ type: 'deletion' });
  });

  it('lets a hotfix branch be deleted once merged', () => {
    expect(rule(HOTFIX, 'deletion')).toBeUndefined();
  });

  it('forbids force pushes', () => {
    for (const body of [MAIN, HOTFIX]) expect(rule(body, 'non_fast_forward')).toEqual({ type: 'non_fast_forward' });
  });

  it('requires signed commits', () => {
    for (const body of [MAIN, HOTFIX]) expect(rule(body, 'required_signatures')).toEqual({ type: 'required_signatures' });
  });

  it('requires CodeQL results through the code-scanning rule', () => {
    for (const body of [MAIN, HOTFIX]) {
      expect(rule(body, 'code_scanning')?.parameters).toEqual({
        code_scanning_tools: [{ tool: 'CodeQL', alerts_threshold: 'errors', security_alerts_threshold: 'high_or_higher' }],
      });
    }
  });

  it('has hotfix carry every rule of main but deletion', () => {
    expect(types(HOTFIX)).toEqual(types(MAIN).filter((t) => t !== 'deletion'));
  });

  it('refuses no checks: a strict rule with none tests nothing', () => {
    expect(() => desiredRulesets({ checks: [] })).toThrow('name at least one required check');
  });
});

describe('auditRulesets', () => {
  it('finds nothing when both match', () => {
    expect(auditRulesets(desiredRulesets({ checks: CHECKS }), { checks: CHECKS })).toEqual([]);
  });

  it('names a missing ruleset', () => {
    expect(auditRulesets([MAIN], { checks: CHECKS })).toEqual(['hotfix: missing']);
  });

  it('names a check that counts from any app', () => {
    const loose = structuredClone(MAIN);
    const params = rule(loose, 'required_status_checks')?.parameters as { required_status_checks: { integration_id?: number }[] };
    delete params.required_status_checks[0]?.integration_id;
    expect(auditRulesets([loose, HOTFIX], { checks: CHECKS })).toContain('a required check counts from any app: build');
  });

  it('names a ruleset that differs', () => {
    const loose = structuredClone(HOTFIX);
    loose.rules = loose.rules.filter((r) => r.type !== 'required_signatures');
    expect(auditRulesets([MAIN, loose], { checks: CHECKS })).toEqual(['hotfix: differs from the design']);
  });

  it('names a hidden bypass list', () => {
    const hidden = { ...MAIN, bypass_actors: null };
    expect(auditRulesets([hidden, HOTFIX], { checks: CHECKS })).toEqual(['main: hides its bypass list; run this with admin rights']);
  });

  it('ignores the fields GitHub adds when it reads a ruleset back', () => {
    const saved = { ...MAIN, id: 7, source: 'shyden-labs/x', node_id: 'RRS_1', _links: {} };
    expect(auditRulesets([saved, HOTFIX], { checks: CHECKS })).toEqual([]);
  });
});

describe('desiredSettings', () => {
  it('merges by squash alone, titled by the pull request', () => {
    expect(desiredSettings().repository).toMatchObject({
      allow_squash_merge: true,
      allow_merge_commit: false,
      allow_rebase_merge: false,
      squash_merge_commit_title: 'PR_TITLE',
    });
  });

  it('allows auto-merge and deletes merged branches', () => {
    expect(desiredSettings().repository).toMatchObject({ allow_auto_merge: true, delete_branch_on_merge: true });
  });

  it('turns immutable releases on', () => {
    expect(desiredSettings().immutableReleases).toBe(true);
  });
});

describe('main', () => {
  const REPO = 'shyden-labs/x';
  const ARGS = [REPO, '--check', 'build=15368', '--check', 'codecov/patch=254'];
  let out: string;
  let calls: string[];
  /** What GitHub holds, changed by each write the script sends. */
  let held: { rulesets: (RulesetBody & { id: number })[]; repo: Record<string, unknown>; immutable: boolean };

  /** gh stood in by method and path, as GitHub would answer. */
  function fakeGh(_file: string, argv: readonly string[], options?: { input?: string }): string {
    const args = [...argv];
    const [method = 'GET', path = ''] = args[1] === '-X' ? [args[2], args[3]] : ['GET', args[1]];
    calls.push(`${method} ${path}`);
    const body = JSON.parse(options?.input ?? '{}') as RulesetBody;
    if (path === `repos/${REPO}/rulesets` && method === 'GET') return JSON.stringify(held.rulesets.map(({ id }) => ({ id })));
    if (path === `repos/${REPO}/rulesets` && method === 'POST') {
      const saved = { ...body, id: held.rulesets.length + 1 };
      held.rulesets.push(saved);
      return JSON.stringify(saved);
    }
    const byId = /rulesets\/(\d+)$/.exec(path);
    if (byId !== null) {
      const index = held.rulesets.findIndex((r) => r.id === Number(byId[1]));
      if (method === 'PUT') held.rulesets[index] = { ...body, id: Number(byId[1]) };
      return JSON.stringify(held.rulesets[index]);
    }
    if (path === `repos/${REPO}` && method === 'PATCH') {
      for (let i = 0; i < args.length; i++) {
        if (args[i] === '-F') {
          const [key = '', value = ''] = (args[i + 1] ?? '').split('=');
          held.repo[key] = ['true', 'false'].includes(value) ? value === 'true' : value;
        }
      }
      return '{}';
    }
    if (path === `repos/${REPO}`) return JSON.stringify(held.repo);
    if (path === `repos/${REPO}/immutable-releases` && method === 'PUT') {
      held.immutable = true;
      return '';
    }
    if (path === `repos/${REPO}/immutable-releases`) {
      if (!held.immutable) throw new Error('gh: Not Found (HTTP 404)');
      return JSON.stringify({ enabled: true, enforced_by_owner: false });
    }
    throw new Error(`unexpected gh call: ${method} ${path}`);
  }

  beforeEach(() => {
    out = '';
    calls = [];
    held = { rulesets: [], repo: { allow_merge_commit: true }, immutable: false };
    gh.mockReset();
    gh.mockImplementation(fakeGh as unknown as typeof execFileSync);
    vi.spyOn(process.stdout, 'write').mockImplementation((text) => {
      out += String(text);
      return true;
    });
  });

  afterEach(() => vi.restoreAllMocks());

  it('refuses anything but a repository and pinned checks', () => {
    for (const args of [
      [],
      ['nope', '--check', 'build=1'],
      [REPO],
      [REPO, '--check', 'build'],
      [REPO, '--check', 'build=x'],
      [REPO, 'build=1'],
    ]) {
      expect(() => main(args)).toThrow('usage: node scripts/repo-setup.ts <owner/repo> --check <context>=<app id>...');
    }
  });

  it('creates both rulesets on a bare repository and reads them back', () => {
    expect(main(ARGS)).toBe(0);
    expect(held.rulesets.map((r) => r.name)).toEqual(['main', 'hotfix']);
    expect(out).toContain('main: create\nhotfix: create\n');
  });

  it('updates a ruleset that differs, by its id', () => {
    held.rulesets.push({ ...MAIN, id: 9, rules: [] });
    expect(main(ARGS)).toBe(0);
    expect(calls).toContain(`PUT repos/${REPO}/rulesets/9`);
    expect(out).toContain('main: update\n');
  });

  it('keeps a ruleset that matches', () => {
    held.rulesets.push({ ...MAIN, id: 3 });
    expect(main(ARGS)).toBe(0);
    expect(calls).not.toContain(`PUT repos/${REPO}/rulesets/3`);
    expect(out).toContain('main: keep\n');
  });

  it('refuses a ruleset aimed at ~DEFAULT_BRANCH, which moves', () => {
    held.rulesets.push({ ...MAIN, name: 'old', id: 4, conditions: { ref_name: { include: ['~DEFAULT_BRANCH'], exclude: [] } } });
    expect(() => main(ARGS)).toThrow('ruleset 4 "old" targets ~DEFAULT_BRANCH');
  });

  it('refuses to overwrite a ruleset whose bypass list it cannot read', () => {
    held.rulesets.push({ ...MAIN, id: 5, bypass_actors: null });
    expect(() => main(ARGS)).toThrow('ruleset 5 "main" hides its bypass list');
  });

  it('fails when a ruleset reads back short', () => {
    const real = fakeGh;
    gh.mockImplementation(((file: string, argv: readonly string[], options?: { input?: string }) => {
      const answer = real(file, argv, options);
      return argv[1] === `repos/${REPO}/rulesets/2` ? JSON.stringify({ ...HOTFIX, rules: [] }) : answer;
    }) as unknown as typeof execFileSync);
    expect(() => main(ARGS)).toThrow('read back, the rulesets fall short:\n  hotfix: differs from the design');
  });

  it('sets the repository settings and reads them back', () => {
    expect(main(ARGS)).toBe(0);
    expect(held.repo).toMatchObject(desiredSettings().repository);
  });

  it('fails when the repository settings read back short', () => {
    const real = fakeGh;
    gh.mockImplementation(((file: string, argv: readonly string[], options?: { input?: string }) => {
      const answer = real(file, argv, options);
      return argv[1] === `repos/${REPO}` ? JSON.stringify({ ...held.repo, allow_merge_commit: true }) : answer;
    }) as unknown as typeof execFileSync);
    expect(() => main(ARGS)).toThrow('read back, the repository falls short:\n  allow_merge_commit is true, not false');
  });

  it('turns immutable releases on and reads that back', () => {
    expect(main(ARGS)).toBe(0);
    expect(calls).toEqual(expect.arrayContaining([`PUT repos/${REPO}/immutable-releases`, `GET repos/${REPO}/immutable-releases`]));
    expect(held.immutable).toBe(true);
  });

  it('fails when immutable releases read back off', () => {
    const real = fakeGh;
    gh.mockImplementation(((file: string, argv: readonly string[], options?: { input?: string }) => {
      if (argv[2] === 'PUT' && argv[3] === `repos/${REPO}/immutable-releases`) return '';
      return real(file, argv, options);
    }) as unknown as typeof execFileSync);
    expect(() => main(ARGS)).toThrow('read back, immutable releases are off');
  });

  it('tells the operator to turn on Require lockfile, which no API sets', () => {
    expect(main(ARGS)).toBe(0);
    expect(out).toContain(`Now turn on "Require lockfile": https://github.com/${REPO}/settings/actions`);
  });
});

describe('README', () => {
  it('gives the operator the command', () => {
    expect(readFileSync('README.md', 'utf8')).toContain('node scripts/repo-setup.ts <owner/repo> --check <context>=<app id>...');
  });

  it('no longer names the replaced script', () => {
    expect(readFileSync('README.md', 'utf8')).not.toContain('branch-rules-setup');
  });
});
