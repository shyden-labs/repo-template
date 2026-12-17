/**
 * The release gate (shyden-labs/repo-template#318; the CI design's Releases, step 5, and "The other kinds"): a
 * release workflow runs it before it stages or deploys anything, and it passes only when
 *
 *   1. the tag's commit is on `main`, or heads a `hotfix/vX.Y.Z` branch, and was merged into one of those;
 *   2. every required check passed on the pull request the commit was merged from (a squash merge makes a new
 *      commit that carries none of them: measured 2026-12-10 on shyden-labs/repo-template#336), reading both
 *      check runs and commit statuses (`codecov/patch` and `SonarCloud Code Analysis` are statuses);
 *   3. Shyden's device sign-off is the newest status under its context on the commit, and the project's App
 *      posted it (`scripts/device-signoff.ts`).
 *
 *   node scripts/release-gate.ts <owner/repo> <sha> --signoff-context <ctx> --signoff-app <login> [--required-checks <a,b,...>]
 *
 * With `--prod` it runs the PROD gate instead (`prodGate`, design Releases step 5), reading the soak from the
 * environment `--test-environment` names (default `test`) and refusing a `--tag` that does not point at <sha>. `<owner/repo> --rollback-target` prints the tag of
 * the release marked latest, the one a failed PROD smoke rolls back to (design Releases step 7). With `--entry`
 * it runs only the first two rules (`entryGate`): a web project's tag is gated before its device sign-off exists.
 * `<owner/repo> --candidate-after <vX.Y.Z>` prints the newest pre-release above that tag, or an empty line: once a
 * hotfix is live, the candidate it replaced on TEST (`candidateAfter`).
 *
 * Every failure is printed as an error annotation, not only the first.
 */
import { execFileSync } from 'node:child_process';
import { runIfEntry } from './cli.ts';
import { toolPath } from './tools.ts';

export const USAGE =
  'usage: node scripts/release-gate.ts <owner/repo> <40-hex sha> --signoff-context <ctx> --signoff-app <login> [--required-checks <a,b,...>] [--prod] [--test-environment <name>] [--tag <tag>]\n' +
  '       node scripts/release-gate.ts <owner/repo> <40-hex sha> --entry [--required-checks <a,b,...>]\n' +
  '       node scripts/release-gate.ts <owner/repo> --rollback-target\n' +
  '       node scripts/release-gate.ts <owner/repo> --candidate-after <vX.Y.Z>';

const REPO_PATTERN = /^[\w.-]+\/[\w.-]+$/;

export interface GateInput {
  repo: string;
  sha: string;
  signoffContext: string;
  signoffApp: string;
  /** The required checks; when absent, `main`'s ruleset names them. */
  requiredChecks?: readonly string[];
  /** The environment whose deployments the PROD gate's soak reads; `test` when absent. */
  testEnvironment?: string;
  /** The release tag the PROD deploy takes its build from; the PROD gate refuses it unless it points at `sha`. */
  tag?: string;
}

/** What the entry gate reads: a web release's tag is gated before any sign-off exists. */
export type EntryInput = Pick<GateInput, 'repo' | 'sha' | 'requiredChecks'>;

/** The parsed answer of `gh api <path>`, every page merged into one. */
export type GhApi = (path: string) => unknown;

interface Status {
  context: string;
  state: string;
  /** GitHub answers null when the poster's account is gone. */
  creator: { login: string } | null;
}

interface CheckRun {
  id: number;
  name: string;
  conclusion: string | null;
  completed_at: string | null;
}

interface PullRequest {
  merged_at: string | null;
  merge_commit_sha: string | null;
  head: { sha: string };
  base: { ref: string };
}

interface Rule {
  type: string;
  parameters?: { required_status_checks?: { context: string }[] };
}

const short = (sha: string): string => sha.slice(0, 12);

/** A branch a release may come from: `main`, or a hotfix branch named for its exact version, `hotfix/vX.Y.Z`. */
export function isReleaseBranch(name: string): boolean {
  if (name === 'main') return true;
  return /^hotfix\/v\d+\.\d+\.\d+$/.test(name);
}

function onMainOrHotfix(input: EntryInput, api: GhApi): string[] {
  const { status } = api(`repos/${input.repo}/compare/main...${input.sha}`) as { status: string };
  if (status === 'identical' || status === 'behind') return [];
  const heads = api(`repos/${input.repo}/commits/${input.sha}/branches-where-head`) as { name: string }[];
  if (heads.some((branch) => isReleaseBranch(branch.name))) return [];
  return [`${short(input.sha)} is not on main or a hotfix/vX.Y.Z branch`];
}

function requiredNames(input: EntryInput, api: GhApi): readonly string[] {
  if (input.requiredChecks !== undefined) return input.requiredChecks;
  const rules = api(`repos/${input.repo}/rules/branches/main`) as Rule[];
  return rules
    .filter((rule) => rule.type === 'required_status_checks')
    .flatMap((rule) => rule.parameters?.required_status_checks ?? [])
    .map((check) => check.context);
}

/** The newest run of a check: the latest completion, then the higher id; a run still going counts as newest. */
function newer(a: CheckRun, b: CheckRun): CheckRun {
  const at = (run: CheckRun): string => run.completed_at ?? '9999';
  if (at(a) !== at(b)) return at(a) > at(b) ? a : b;
  return a.id > b.id ? a : b;
}

function requiredChecks(input: EntryInput, api: GhApi): string[] {
  const names = requiredNames(input, api);
  if (names.length === 0) return ['no required checks named'];

  const pulls = api(`repos/${input.repo}/commits/${input.sha}/pulls`) as PullRequest[];
  const merged = pulls.find((pull) => pull.merged_at !== null && pull.merge_commit_sha === input.sha);
  if (merged === undefined) return [`${short(input.sha)} came from no merged pull request`];
  if (!isReleaseBranch(merged.base.ref)) {
    return [`${short(input.sha)} was merged into ${merged.base.ref}, not main or a hotfix/vX.Y.Z branch`];
  }
  const head = merged.head.sha;

  const { check_runs: runs } = api(`repos/${input.repo}/commits/${head}/check-runs?per_page=100`) as { check_runs: CheckRun[] };
  const statuses = api(`repos/${input.repo}/commits/${head}/statuses`) as Status[];

  return names.flatMap((name) => {
    const [first, ...others] = runs.filter((run) => run.name === name);
    if (first !== undefined) {
      const run = others.reduce((newest, other) => newer(newest, other), first);
      if (run.completed_at === null) return [`${name}: not finished`];
      return run.conclusion === 'success' ? [] : [`${name}: ${run.conclusion ?? 'no conclusion'}`];
    }
    const status = statuses.find((candidate) => candidate.context === name);
    if (status === undefined) return [`${name}: never ran on ${short(head)}`];
    return status.state === 'success' ? [] : [`${name}: ${status.state}`];
  });
}

function signoff(input: GateInput, api: GhApi): string[] {
  const statuses = api(`repos/${input.repo}/commits/${input.sha}/statuses`) as Status[];
  const newest = statuses.find((status) => status.context === input.signoffContext);
  if (newest === undefined) return [`no ${input.signoffContext} status on ${short(input.sha)}`];
  if (newest.state !== 'success') return [`${input.signoffContext} reads ${newest.state}`];
  const poster = newest.creator?.login ?? 'unknown';
  if (poster !== input.signoffApp) {
    return [`${input.signoffContext} was posted by ${poster}, not ${input.signoffApp}`];
  }
  return [];
}

/** Every reason the gate fails, one line each; empty means it passes. */
/**
 * A web project's tag entry gate (shyden-labs/repo-template#313): the commit is on `main` or heads a
 * `hotfix/vX.Y.Z` branch, and its required checks passed. The device sign-off comes later, on TEST.
 */
export function entryGate(input: EntryInput, api: GhApi): string[] {
  return [...onMainOrHotfix(input, api), ...requiredChecks(input, api)];
}

export function releaseGate(input: GateInput, api: GhApi): string[] {
  return [...onMainOrHotfix(input, api), ...requiredChecks(input, api), ...signoff(input, api)];
}

interface Issue {
  number: number;
  title: string;
  /** Set on a pull request: GitHub's issues list holds pull requests too. */
  pull_request?: unknown;
}

/** Each open issue labelled `blocking` (pull requests left out). */
function blockingIssues(input: GateInput, api: GhApi): string[] {
  const open = api(`repos/${input.repo}/issues?labels=blocking&state=open&per_page=100`) as Issue[];
  return open.filter((issue) => issue.pull_request === undefined).map((issue) => `blocking issue ${issue.number} is open: ${issue.title}`);
}

const SOAK_HOURS = 24;
const HOUR_MS = 3_600_000;

interface DeploymentStatus {
  state: string;
  created_at: string;
}

/**
 * The commit's newest successful TEST deployment, read from GitHub's deployment record, at least 24 hours ago:
 * a candidate put back on TEST after a hotfix starts its 24 hours again (design, Releases step 8).
 */
function soak(input: GateInput, api: GhApi, now: number): string[] {
  const deployments = api(
    `repos/${input.repo}/deployments?sha=${input.sha}&environment=${input.testEnvironment ?? 'test'}&per_page=100`,
  ) as { id: number }[];
  const succeeded = deployments.flatMap((deployment) =>
    (api(`repos/${input.repo}/deployments/${deployment.id}/statuses?per_page=100`) as DeploymentStatus[])
      .filter((status) => status.state === 'success')
      .map((status) => Date.parse(status.created_at)),
  );
  if (succeeded.length === 0) return [`${short(input.sha)} has no successful TEST deployment`];
  // GitHub stamps the status; the runner's clock can trail it by seconds, so a fresh deployment reads 0 h, not -1.
  const hours = (now - Math.max(...succeeded)) / HOUR_MS;
  return hours >= SOAK_HOURS
    ? []
    : [`${short(input.sha)} has soaked on TEST for ${Math.max(0, Math.floor(hours))} h; PROD needs ${SOAK_HOURS} h`];
}

/**
 * The PROD gate (shyden-labs/repo-template#319, design Releases step 5): the release gate, at least 24 hours
 * since the commit's TEST deployment succeeded, and no open issue labelled `blocking`.
 */
export function prodGate(input: GateInput, api: GhApi, now: number = Date.now()): string[] {
  return [...tagOnCommit(input, api), ...releaseGate(input, api), ...soak(input, api, now), ...blockingIssues(input, api)];
}

/** The tag whose build is deployed must point at the commit the gate checks, or the gate proves another build. */
function tagOnCommit(input: GateInput, api: GhApi): string[] {
  if (input.tag === undefined) return [];
  const { sha } = api(`repos/${input.repo}/commits/${input.tag}`) as { sha: string };
  return sha === input.sha ? [] : [`tag ${input.tag} points at ${short(sha)}, not the gated commit ${short(input.sha)}`];
}

const RELEASE_TAG = /^v(\d+)\.(\d+)\.(\d+)$/;

type Version = readonly [number, number, number];

/** A release tag's three numbers, or nothing for any other tag. */
function versionOf(tag: string): Version | undefined {
  const match = RELEASE_TAG.exec(tag);
  return match === null ? undefined : [Number(match[1]), Number(match[2]), Number(match[3])];
}

/** Negative, zero or positive as version a is below, equal to or above version b. */
function compareVersions(a: Version, b: Version): number {
  return a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
}

interface Release {
  tag_name: string;
  prerelease: boolean;
  draft: boolean;
}

/**
 * The newest pre-release above `tag`, or '' when there is none: once a hotfix is live, the candidate it
 * replaced on TEST, which goes back there (design, Releases step 8; shyden-labs/repo-template#313).
 */
export function candidateAfter(repo: string, tag: string, api: GhApi): string {
  const floor = versionOf(tag);
  if (floor === undefined) throw new Error(USAGE);
  let best: { tag: string; version: Version } | undefined;
  for (const release of api(`repos/${repo}/releases?per_page=100`) as Release[]) {
    const version = versionOf(release.tag_name);
    if (release.draft || !release.prerelease || version === undefined || compareVersions(version, floor) <= 0) continue;
    if (best === undefined || compareVersions(version, best.version) > 0) best = { tag: release.tag_name, version };
  }
  return best?.tag ?? '';
}

/** The tag of the release marked latest: the build a failed PROD smoke rolls back to. */
export function rollbackTarget(repo: string, api: GhApi): string {
  try {
    return (api(`repos/${repo}/releases/latest`) as { tag_name: string }).tag_name;
  } catch (error) {
    if (error instanceof Error && error.message.includes('HTTP 404')) throw new Error('no live release to roll back to', { cause: error });
    throw error;
  }
}

/** `gh api --paginate --slurp` prints every page in one array: lists are joined, check-run pages merged. */
function mergePages(pages: unknown[]): unknown {
  if (pages.every((page) => Array.isArray(page))) return (pages as unknown[][]).flat();
  if (pages.every((page) => typeof page === 'object' && page !== null && 'check_runs' in page)) {
    return { check_runs: (pages as { check_runs: CheckRun[] }[]).flatMap((page) => page.check_runs) };
  }
  return pages[0];
}

function ghApi(path: string): unknown {
  const answer = execFileSync(toolPath('gh'), ['api', '--paginate', '--slurp', path], { encoding: 'utf8' });
  return mergePages(JSON.parse(answer) as unknown[]);
}

const VALUED_FLAGS = ['--signoff-context', '--signoff-app', '--required-checks', '--test-environment', '--tag'];

type Mode = 'release' | 'prod' | 'entry';

interface Command {
  input: GateInput;
  mode: Mode;
}

function parseArgs(args: string[]): Command {
  const [repo, sha, ...flags] = args;
  if (repo === undefined || sha === undefined || !REPO_PATTERN.test(repo) || !/^[0-9a-f]{40}$/.test(sha)) {
    throw new Error(USAGE);
  }
  const values = new Map<string, string>();
  let prod = false;
  let entry = false;
  for (let i = 0; i < flags.length; i += 1) {
    const flag = flags[i] as string;
    if (flag === '--prod') {
      prod = true;
      continue;
    }
    if (flag === '--entry') {
      entry = true;
      continue;
    }
    const value = flags[i + 1];
    if (!VALUED_FLAGS.includes(flag) || value === undefined) throw new Error(USAGE);
    values.set(flag, value);
    i += 1;
  }
  if (entry && (prod || [...values.keys()].some((flag) => flag !== '--required-checks'))) throw new Error(USAGE);
  if (entry) return { input: { repo, sha, signoffContext: '', signoffApp: '', ...entryChecks(values) }, mode: 'entry' };
  const signoffContext = values.get('--signoff-context')?.trim() ?? '';
  const signoffApp = values.get('--signoff-app')?.trim() ?? '';
  if (signoffContext === '' || signoffApp === '') throw new Error(USAGE);
  const input: GateInput = { repo, sha, signoffContext, signoffApp };
  const testEnvironment = values.get('--test-environment')?.trim();
  if (testEnvironment === '') throw new Error(USAGE);
  if (testEnvironment !== undefined) input.testEnvironment = testEnvironment;
  const tag = values.get('--tag')?.trim();
  if (tag === '') throw new Error(USAGE);
  if (tag !== undefined) input.tag = tag;
  return { input: { ...input, ...entryChecks(values) }, mode: prod ? 'prod' : 'release' };
}

/** `--required-checks a,b`, when given, as the list the gates read instead of `main`'s ruleset. */
function entryChecks(values: Map<string, string>): Pick<GateInput, 'requiredChecks'> {
  const list = values.get('--required-checks');
  if (list === undefined) return {};
  return {
    requiredChecks: list
      .split(',')
      .map((name) => name.trim())
      .filter((name) => name !== ''),
  };
}

const GATES: Record<Mode, { name: string; run: (input: GateInput) => string[] }> = {
  release: { name: 'release gate', run: (input) => releaseGate(input, ghApi) },
  prod: { name: 'prod gate', run: (input) => prodGate(input, ghApi) },
  entry: { name: 'entry gate', run: (input) => entryGate(input, ghApi) },
};

export function main(args: string[], say: (line: string) => void = (line) => void process.stdout.write(`${line}\n`)): number {
  const [repo, mode] = args;
  if (args.length === 3 && mode === '--candidate-after') {
    if (!REPO_PATTERN.test(repo as string) || versionOf(args[2] as string) === undefined) throw new Error(USAGE);
    say(candidateAfter(repo as string, args[2] as string, ghApi));
    return 0;
  }
  if (args.length === 2 && mode === '--rollback-target') {
    if (!REPO_PATTERN.test(repo as string)) throw new Error(USAGE);
    say(rollbackTarget(repo as string, ghApi));
    return 0;
  }
  const command = parseArgs(args);
  const { input } = command;
  const { name, run } = GATES[command.mode];
  const failures = run(input);
  if (failures.length === 0) {
    say(`${name}: passed on ${short(input.sha)}`);
    return 0;
  }
  for (const failure of failures) say(`::error title=${name}::${failure}`);
  return 1;
}

await runIfEntry(import.meta.url, main);
