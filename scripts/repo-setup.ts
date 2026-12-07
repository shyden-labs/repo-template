/**
 * Sets a repository up the way the CI design asks (docs/superpowers/specs/2026-12-07-ci-and-environments-design.md,
 * "Branches and rules"; shyden-labs/repo-template#292), and reads each part back:
 *
 * - two rulesets, `main` and `hotfix/*`, identical but for deletion (a hotfix branch is deleted once merged):
 *   a pull request merged by squash alone; the named checks, strict, each pinned to the app that posts it;
 *   CodeQL results through the code-scanning rule; signed commits; no force push; no bypass for anyone;
 * - squash merging alone, titled by the pull request; auto-merge allowed; merged branches deleted;
 * - immutable releases on.
 *
 * GitHub documents no API for the "Require lockfile" Actions policy (its Actions policies API knows only
 * actor and event rules), so the script ends by naming that one Settings step. Run once per repository, by
 * the operator (rulesets need admin rights):
 *
 *   node scripts/repo-setup.ts <owner/repo> --check <context>=<app id>...
 *
 * App ids: GitHub Actions 15368, Codecov 254, SonarCloud 12526 (the design's "Measured").
 */
import { execFileSync } from 'node:child_process';
import { runIfEntry } from './cli.ts';
import { toolPath } from './tools.ts';

export interface Rule {
  type: string;
  parameters?: unknown;
}

/** An actor let past a ruleset's rules. */
export interface BypassActor {
  actor_id: number;
  actor_type: string;
  bypass_mode: string;
}

/** The body of GitHub's "create a repository ruleset" call. */
export interface RulesetBody {
  name: string;
  /** GitHub shows the list only to an admin and answers `null` to anyone else. */
  bypass_actors: BypassActor[] | null;
  target: string;
  enforcement: string;
  conditions: { ref_name: { include: string[]; exclude: string[] } };
  rules: Rule[];
}

/** A required check and the app whose report alone counts for it. */
export type RequiredCheck = { context: string; integrationId: number };

interface ChecksParameters {
  required_status_checks?: { context: string; integration_id?: number }[];
}

const USAGE = 'usage: node scripts/repo-setup.ts <owner/repo> --check <context>=<app id>...';

/** The two rulesets the design asks for, `main` first. */
export function desiredRulesets(input: { checks: RequiredCheck[] }): [main: RulesetBody, hotfix: RulesetBody] {
  if (input.checks.length === 0) {
    throw new Error('name at least one required check: a strict rule with no checks tests nothing');
  }
  const rules: Rule[] = [
    { type: 'deletion' },
    { type: 'non_fast_forward' },
    { type: 'required_signatures' },
    {
      type: 'pull_request',
      parameters: {
        required_approving_review_count: 0,
        dismiss_stale_reviews_on_push: false,
        require_code_owner_review: false,
        require_last_push_approval: false,
        required_review_thread_resolution: false,
        allowed_merge_methods: ['squash'],
      },
    },
    {
      type: 'required_status_checks',
      parameters: {
        strict_required_status_checks_policy: true,
        do_not_enforce_on_create: false,
        required_status_checks: input.checks.map((c) => ({ context: c.context, integration_id: c.integrationId })),
      },
    },
    {
      // GitHub's own defaults for the rule: errors, and security alerts high or higher.
      type: 'code_scanning',
      parameters: {
        code_scanning_tools: [{ tool: 'CodeQL', alerts_threshold: 'errors', security_alerts_threshold: 'high_or_higher' }],
      },
    },
  ];
  const ruleset = (name: string, ref: string, own: Rule[]): RulesetBody => ({
    name,
    target: 'branch',
    enforcement: 'active',
    conditions: { ref_name: { include: [ref], exclude: [] } },
    rules: own,
    bypass_actors: [],
  });
  return [
    ruleset('main', 'refs/heads/main', rules),
    ruleset(
      'hotfix',
      'refs/heads/hotfix/*',
      rules.filter((r) => r.type !== 'deletion'),
    ),
  ];
}

/** Objects with their keys sorted, so two rulesets compare by content alone. */
function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) =>
    v !== null && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)))
      : v,
  );
}

/** The fields this script sets; GitHub adds its own (id, source, links) when it reads a ruleset back. */
const shape = ({ name, target, enforcement, conditions, rules, bypass_actors }: RulesetBody): string =>
  canonical({ name, target, enforcement, conditions, rules, bypass_actors });

/** Every way the rulesets fall short of the design; empty when they match. */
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
      .flatMap((r) => (r.parameters as ChecksParameters | undefined)?.required_status_checks ?? []);
    for (const check of checks) {
      if (check.integration_id === undefined) problems.push(`a required check counts from any app: ${check.context}`);
    }
    if (shape(found) !== shape(want)) problems.push(`${want.name}: differs from the design`);
  }
  return problems;
}

/** The repository settings a template copy does not carry, and immutable releases. */
export function desiredSettings() {
  return {
    repository: {
      allow_squash_merge: true,
      allow_merge_commit: false,
      allow_rebase_merge: false,
      squash_merge_commit_title: 'PR_TITLE',
      allow_auto_merge: true,
      delete_branch_on_merge: true,
    } as Record<string, boolean | string>,
    immutableReleases: true,
  };
}

/** gh's answer, parsed when it has one. */
function gh(args: string[], input?: string): unknown {
  const text = execFileSync(toolPath('gh'), args, { encoding: 'utf8', input });
  return text.trim() === '' ? undefined : JSON.parse(text);
}

function parseArgs(args: string[]): { repo: string; checks: RequiredCheck[] } {
  const [repo, ...rest] = args;
  const checks: RequiredCheck[] = [];
  for (let i = 0; i < rest.length; i += 2) {
    const match = rest[i] === '--check' ? /^(.+)=(\d+)$/.exec(rest[i + 1] ?? '') : null;
    if (match === null) throw new Error(USAGE);
    const [, context = '', id = ''] = match;
    checks.push({ context, integrationId: Number(id) });
  }
  if (repo === undefined || !/^[^/\s]+\/[^/\s]+$/.test(repo) || checks.length === 0) throw new Error(USAGE);
  return { repo, checks };
}

type Existing = RulesetBody & { id: number };

/** Creates, updates or keeps each ruleset, then reads them all back. */
function setRulesets(repo: string, checks: RequiredCheck[]): void {
  const summaries = gh(['api', `repos/${repo}/rulesets`]) as { id: number }[];
  const existing = summaries.map((s) => gh(['api', `repos/${repo}/rulesets/${s.id}`]) as Existing);
  for (const r of existing) {
    // A ruleset aimed at the default branch moves when it changes: how ShyTalk's main lost its rules (2026-10-13).
    if (r.conditions.ref_name.include.includes('~DEFAULT_BRANCH')) {
      throw new Error(
        `ruleset ${r.id} "${r.name}" targets ~DEFAULT_BRANCH, which moves when the default branch changes: retarget or delete it first`,
      );
    }
  }
  const ids: number[] = [];
  for (const body of desiredRulesets({ checks })) {
    const found = existing.find((r) => r.name === body.name);
    let action = 'create';
    if (found === undefined) {
      ids.push((gh(['api', '-X', 'POST', `repos/${repo}/rulesets`, '--input', '-'], JSON.stringify(body)) as Existing).id);
    } else {
      // A hidden bypass list cannot be compared, and writing over it could drop someone's bypass unseen.
      if (!Array.isArray(found.bypass_actors)) {
        throw new TypeError(`ruleset ${found.id} "${found.name}" hides its bypass list: run this with admin rights`);
      }
      action = shape(found) === shape(body) ? 'keep' : 'update';
      if (action === 'update') gh(['api', '-X', 'PUT', `repos/${repo}/rulesets/${found.id}`, '--input', '-'], JSON.stringify(body));
      ids.push(found.id);
    }
    process.stdout.write(`${body.name}: ${action}\n`);
  }
  const saved = ids.map((id) => gh(['api', `repos/${repo}/rulesets/${id}`]) as RulesetBody);
  const problems = auditRulesets(saved, { checks });
  if (problems.length > 0) throw new Error(`read back, the rulesets fall short:\n  ${problems.join('\n  ')}`);
}

/** Sets the repository's own settings and immutable releases, then reads both back. */
function setSettings(repo: string): void {
  const want = desiredSettings();
  gh([
    'api',
    '-X',
    'PATCH',
    `repos/${repo}`,
    ...Object.entries(want.repository).flatMap(([key, value]) => ['-F', `${key}=${String(value)}`]),
  ]);
  const held = gh(['api', `repos/${repo}`]) as Record<string, unknown>;
  const short = Object.entries(want.repository)
    .filter(([key, value]) => held[key] !== value)
    .map(([key, value]) => `${key} is ${String(held[key])}, not ${String(value)}`);
  if (short.length > 0) throw new Error(`read back, the repository falls short:\n  ${short.join('\n  ')}`);
  gh(['api', '-X', 'PUT', `repos/${repo}/immutable-releases`]);
  // GitHub answers 404 when immutable releases are off.
  if (!immutableReleasesOn(repo)) throw new Error('read back, immutable releases are off');
}

/** Whether immutable releases are on: GitHub answers 404 when they are off, and any other failure is thrown. */
function immutableReleasesOn(repo: string): boolean {
  try {
    return (gh(['api', `repos/${repo}/immutable-releases`]) as { enabled?: boolean }).enabled === true;
  } catch (error) {
    if (error instanceof Error && error.message.includes('HTTP 404')) return false;
    throw error;
  }
}

export function main(args: string[]): number {
  const { repo, checks } = parseArgs(args);
  setRulesets(repo, checks);
  setSettings(repo);
  process.stdout.write(
    `${repo}: main and hotfix/* rulesets set; squash merging alone, titled by the pull request; auto-merge on; merged branches deleted; immutable releases on.\n` +
      `Now turn on "Require lockfile": https://github.com/${repo}/settings/actions (Policies), which no API sets.\n`,
  );
  return 0;
}

await runIfEntry(import.meta.url, main);
