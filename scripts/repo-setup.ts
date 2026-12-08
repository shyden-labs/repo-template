/**
 * Sets up a repository the way the CI and environments design asks
 * (docs/superpowers/specs/2026-12-07-ci-and-environments-design.md; shyden-labs/repo-template#292):
 * a `main` ruleset and a `hotfix/*` ruleset (pull request merged by squash alone, strict required checks
 * each pinned to the app that posts it, CodeQL through the code-scanning rule, signed commits, no force
 * push, no bypass; `main` also forbids deletion), then squash merges titled by the pull request,
 * auto-merge, merged-branch deletion and immutable releases. Every other repository ruleset is deleted, after
 * the new ones are written, since rulesets that match a branch all apply at once. Every write is read back, and the run fails
 * naming what still falls short. Run by the operator (rulesets need admin rights):
 *
 *   node scripts/repo-setup.ts <owner/repo> --check <context>=<app id>...
 *
 * GitHub documents no API for the "Require lockfile" Actions policy (checked 2026-12-07), so the closing
 * line names that Settings step.
 */
import { execFileSync } from 'node:child_process';
import { runIfEntry } from './cli.ts';
import { toolPath } from './tools.ts';

export interface RequiredCheck {
  context: string;
  integrationId: number;
}

export interface Rule {
  type: string;
  parameters?: Record<string, unknown>;
}

/** The body of GitHub's "create a repository ruleset" call, and the ruleset as GitHub answers it. */
export interface RulesetBody {
  name: string;
  target: string;
  enforcement: string;
  conditions: { ref_name: { include: string[]; exclude: string[] } };
  rules: Rule[];
  /** GitHub shows the bypass list only to an admin, and answers `null` to anyone else. */
  bypass_actors: unknown[] | null;
}

interface ChecksParameters {
  required_status_checks: { context: string; integration_id?: number }[];
}

const USAGE = 'usage: node scripts/repo-setup.ts <owner/repo> --check <context>=<app id>...';

const RULESET_BRANCHES = [
  { name: 'main', ref: 'refs/heads/main', deletion: true },
  { name: 'hotfix', ref: 'refs/heads/hotfix/*', deletion: false },
];

export function desiredRulesets(input: { checks: RequiredCheck[] }): RulesetBody[] {
  return RULESET_BRANCHES.map(({ name, ref, deletion }) => ({
    name,
    target: 'branch',
    enforcement: 'active',
    conditions: { ref_name: { include: [ref], exclude: [] } },
    rules: [
      ...(deletion ? [{ type: 'deletion' }] : []),
      { type: 'non_fast_forward' },
      { type: 'required_signatures' },
      {
        type: 'pull_request',
        parameters: {
          allowed_merge_methods: ['squash'],
          dismiss_stale_reviews_on_push: false,
          require_code_owner_review: false,
          require_last_push_approval: false,
          required_approving_review_count: 0,
          required_review_thread_resolution: false,
        },
      },
      {
        type: 'required_status_checks',
        parameters: {
          strict_required_status_checks_policy: true,
          // Stated, so the read-back compares it: true would let a new branch skip the checks.
          do_not_enforce_on_create: false,
          required_status_checks: input.checks.map((c) => ({ context: c.context, integration_id: c.integrationId })),
        },
      },
      {
        type: 'code_scanning',
        parameters: {
          code_scanning_tools: [{ tool: 'CodeQL', alerts_threshold: 'errors', security_alerts_threshold: 'high_or_higher' }],
        },
      },
    ],
    bypass_actors: [],
  }));
}

/**
 * Whether `found` holds everything `want` does. GitHub adds fields to what it saves and returns rules and
 * checks in its own order, so objects may carry more keys, and arrays must match in length with each
 * wanted element held by some found one.
 */
function contains(found: unknown, want: unknown): boolean {
  if (Array.isArray(want)) {
    return Array.isArray(found) && found.length === want.length && want.every((w) => found.some((f) => contains(f, w)));
  }
  if (typeof want === 'object' && want !== null) {
    return (
      typeof found === 'object' &&
      found !== null &&
      Object.entries(want).every(([key, value]) => contains((found as Record<string, unknown>)[key], value))
    );
  }
  return found === want;
}

/** What falls short of the design in `rulesets`, one line each; empty when they match. */
export function auditRulesets(rulesets: RulesetBody[], input: { checks: RequiredCheck[] }): string[] {
  const problems: string[] = [];
  for (const want of desiredRulesets(input)) {
    const found = rulesets.find((r) => r.name === want.name);
    if (found === undefined) {
      problems.push(`${want.name}: missing`);
      continue;
    }
    if (!Array.isArray(found.bypass_actors)) {
      problems.push(`${want.name}: hides its bypass list; run this with admin rights`);
      continue;
    }
    const checks = found.rules
      .filter((r) => r.type === 'required_status_checks')
      .flatMap((r) => (r.parameters as unknown as ChecksParameters).required_status_checks);
    for (const check of checks) {
      if (check.integration_id === undefined) problems.push(`a required check counts from any app: ${check.context}`);
    }
    const { name, target, enforcement, conditions, rules, bypass_actors } = found;
    if (!contains({ name, target, enforcement, conditions, rules, bypass_actors }, want)) {
      problems.push(`${want.name}: differs from the design`);
    }
  }
  return problems;
}

export function desiredSettings(): { repository: Record<string, boolean | string>; immutableReleases: true } {
  return {
    repository: {
      allow_squash_merge: true,
      allow_merge_commit: false,
      allow_rebase_merge: false,
      squash_merge_commit_title: 'PR_TITLE',
      allow_auto_merge: true,
      delete_branch_on_merge: true,
    },
    immutableReleases: true,
  };
}

function parseArgs(args: string[]): { repo: string; checks: RequiredCheck[] } {
  const [repo, ...rest] = args;
  if (repo === undefined || !/^[^/\s]+\/[^/\s]+$/.test(repo) || rest.length === 0 || rest.length % 2 !== 0) {
    throw new Error(USAGE);
  }
  const checks: RequiredCheck[] = [];
  for (let i = 0; i < rest.length; i += 2) {
    const match = /^(.+)=(\d+)$/.exec(rest[i + 1] as string);
    if (rest[i] !== '--check' || match === null) throw new Error(USAGE);
    checks.push({ context: match[1] as string, integrationId: Number(match[2]) });
  }
  return { repo, checks };
}

/** gh's JSON answer; a write GitHub answers with no body (204) gives `undefined`. */
function gh(args: string[], input?: string): unknown {
  const text = execFileSync(toolPath('gh'), args, { encoding: 'utf8', input });
  return text === '' ? undefined : JSON.parse(text);
}

const fallsShort = (what: string, problems: string[]): Error => new Error(`read back, ${what}:\n  ${problems.join('\n  ')}`);

export function main(args: string[]): number {
  const { repo, checks } = parseArgs(args);
  const input = { checks };
  // Repository rulesets only: an organization's rulesets cannot be changed here.
  const list = () => gh(['api', `repos/${repo}/rulesets?includes_parents=false`]) as { id: number; name: string }[];
  const existing = list();
  const desired = desiredRulesets(input);
  const savedIds: number[] = [];
  // The new rulesets are written before any old one goes, so main is never left unprotected.
  for (const body of desired) {
    const before = existing.find((r) => r.name === body.name);
    const write =
      before === undefined
        ? ['api', '-X', 'POST', `repos/${repo}/rulesets`, '--input', '-']
        : ['api', '-X', 'PUT', `repos/${repo}/rulesets/${before.id}`, '--input', '-'];
    savedIds.push((gh(write, JSON.stringify(body)) as { id: number }).id);
    process.stdout.write(`${body.name}: ${before === undefined ? 'create' : 'update'}\n`);
  }
  // Every ruleset that applies to a branch applies at once, so an old one left in place could clash
  // with the design (develop's merge-commit-only main-merges against main's squash-only).
  const isOld = (r: { name: string }) => !desired.some((d) => d.name === r.name);
  for (const old of existing.filter(isOld)) {
    gh(['api', '-X', 'DELETE', `repos/${repo}/rulesets/${old.id}`]);
    process.stdout.write(`${old.name}: delete\n`);
  }
  const leftOver = list()
    .filter(isOld)
    .map((r) => `${r.name}: still there`);
  const rulesetProblems = [
    ...leftOver,
    ...auditRulesets(
      savedIds.map((id) => gh(['api', `repos/${repo}/rulesets/${id}`]) as RulesetBody),
      input,
    ),
  ];
  if (rulesetProblems.length > 0) throw fallsShort('the rulesets fall short', rulesetProblems);

  const { repository } = desiredSettings();
  gh(['api', '-X', 'PATCH', `repos/${repo}`, '--input', '-'], JSON.stringify(repository));
  const saved = gh(['api', `repos/${repo}`]) as Record<string, unknown>;
  const settingProblems = Object.entries(repository)
    .filter(([key, want]) => saved[key] !== want)
    .map(([key, want]) => `${key} is ${String(saved[key])}, wants ${String(want)}`);
  if (settingProblems.length > 0) throw fallsShort('the repository falls short', settingProblems);

  gh(['api', '-X', 'PUT', `repos/${repo}/immutable-releases`]);
  if (!(gh(['api', `repos/${repo}/immutable-releases`]) as { enabled: boolean }).enabled) {
    throw new Error('read back, immutable releases are off');
  }
  process.stdout.write(
    `${repo}: rulesets main and hotfix/* read back as designed; squash merging, auto-merge, merged-branch deletion and immutable releases on.\n` +
      'Last step, by hand (no API sets it): Settings > Actions > Policies > New policy (Active, All workflows), tick "Require lockfile".\n',
  );
  return 0;
}

await runIfEntry(import.meta.url, main);
