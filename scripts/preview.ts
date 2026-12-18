/**
 * The rules behind every pull request's DEV preview (shyden-labs/repo-template#312; the v0.2.0 design, goal 2).
 * Each preview is a Cloudflare Workers Preview `t<n>` under the DEV Worker `<product>-dev`, with its own D1
 * database `<product>-dev-t<n>`. `n` is the ticket in the title's closing `(Refs ...)`, or a Dependabot pull
 * request's own number (GitHub numbers issues and pull requests in one sequence, so the two never collide).
 * The workflows (deploy-preview.yml, teardown-preview.yml, sweep-previews.yml) call it:
 *
 *   node scripts/preview.ts number                          env TITLE, AUTHOR, PR_NUMBER; prints n
 *   node scripts/preview.ts check                           env PRODUCT, N, PR_NUMBER, CAP, OPEN_PRS, DATABASES
 *   node scripts/preview.ts sweep                           env PRODUCT, OPEN_PRS, DATABASES; prints each n to remove
 *
 * OPEN_PRS is `gh pr list --json number,title,author,isCrossRepository`; DATABASES is `cf d1 list --per-page 100 --fields name`
 * (one page holds every database: the free plan allows 10). The preview's own database is bound by the
 * project's cloudflare.config.ts, which `cf previews deploy` builds with `isPreview` set
 * (shyden-labs/repo-template#359).
 */
import { runIfEntry } from './cli.ts';
import { DEPENDABOT, refsTicket } from './pr-title.ts';

export interface OpenPr {
  number: number;
  title: string;
  author: string;
}

/** The number a pull request's preview takes, or null when its title names no ticket. */
export function previewNumber(pr: OpenPr): number | null {
  return pr.author === DEPENDABOT ? pr.number : refsTicket(pr.title);
}

export const previewName = (n: number): string => `t${n}`;
export const databaseName = (product: string, n: number): string => `${product}-dev-${previewName(n)}`;

/** The preview numbers of this product's preview databases. */
function previewDatabases(databases: string[], product: string): number[] {
  const pattern = new RegExp(`^${product.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`)}-dev-t(\\d+)$`);
  return databases.flatMap((name) => {
    const n = pattern.exec(name)?.[1];
    return n === undefined ? [] : [Number(n)];
  });
}

/**
 * Null while a slot is free; otherwise why not, naming the pull request that holds each slot. The free plan
 * allows 10 D1 databases; DEV main and TEST hold two, so the cap is 8. This preview's own database never
 * counts, so a second push to it always deploys.
 */
export function slotProblem(databases: string[], product: string, cap: number, n: number, openPrs: OpenPr[]): string | null {
  const held = previewDatabases(databases, product).filter((m) => m !== n);
  if (held.length < cap) return null;
  const holders = held.map((m) => {
    const holder = openPrs.find((pr) => previewNumber(pr) === m);
    return holder === undefined ? `t${m} (no open pull request; the daily sweep removes it)` : `t${m} (pull request #${holder.number})`;
  });
  return `No preview slot: ${held.length} of ${cap} in use, held by ${holders.join(', ')}. Run again once one closes.`;
}

/** Null when no other open pull request names this ticket; otherwise why not, naming the lowest-numbered one. */
export function duplicateProblem(openPrs: OpenPr[], n: number, prNumber: number): string | null {
  const first = openPrs.filter((pr) => pr.number !== prNumber && previewNumber(pr) === n).sort((a, b) => a.number - b.number)[0];
  return first === undefined
    ? null
    : `Ticket ${n} already has a preview from pull request #${first.number}. One open pull request per ticket gets a preview.`;
}

/** The first reason this preview may not deploy, or null. */
export function checkProblem(input: {
  databases: string[];
  product: string;
  cap: number;
  n: number;
  prNumber: number;
  openPrs: OpenPr[];
}): string | null {
  return (
    duplicateProblem(input.openPrs, input.n, input.prNumber) ??
    slotProblem(input.databases, input.product, input.cap, input.n, input.openPrs)
  );
}

/** The previews no open pull request names, in order: closed, or left behind by a retitle. */
export function sweepTargets(databases: string[], product: string, openPrs: OpenPr[]): number[] {
  const named = new Set(openPrs.map(previewNumber));
  return previewDatabases(databases, product)
    .filter((n) => !named.has(n))
    .sort((a, b) => a - b);
}

type Env = Record<string, string | undefined>;

function need(env: Env, name: string): string {
  const value = env[name];
  if (value === undefined) throw new Error(`${name} is not set`);
  return value;
}

function count(env: Env, name: string): number {
  const value = need(env, name);
  if (!/^\d+$/.test(value)) throw new Error(`${name} is ${value}, not a number`);
  return Number(value);
}

/**
 * The open pull requests that may hold a preview. A fork's is given no secrets, so it has none, and its title is
 * anyone's to write. gh names a GitHub App `app/<name>` here; the event payload, and so the title rule, says
 * `<name>[bot]`.
 */
function openPrs(env: Env): OpenPr[] {
  const list = JSON.parse(need(env, 'OPEN_PRS')) as {
    number: number;
    title: string;
    author: { login: string };
    isCrossRepository?: boolean;
  }[];
  return list
    .filter((pr) => pr.isCrossRepository !== true)
    .map((pr) => ({ number: pr.number, title: pr.title, author: pr.author.login.replace(/^app\/(.+)$/, '$1[bot]') }));
}

const databases = (env: Env): string[] => (JSON.parse(need(env, 'DATABASES')) as { name: string }[]).map((d) => d.name);

const USAGE = 'usage: node scripts/preview.ts number | check | sweep';

function run(args: string[], env: Env, out: (line: string) => void): string | null {
  const [command] = args;
  switch (command) {
    case 'number': {
      const n = previewNumber({ number: count(env, 'PR_NUMBER'), title: need(env, 'TITLE'), author: env['AUTHOR'] ?? '' });
      if (n === null) return 'The title names no ticket: end it with (Refs #N) or (Refs owner/repo#N), and push again.';
      out(String(n));
      return null;
    }
    case 'check':
      return checkProblem({
        databases: databases(env),
        product: need(env, 'PRODUCT'),
        cap: count(env, 'CAP'),
        n: count(env, 'N'),
        prNumber: count(env, 'PR_NUMBER'),
        openPrs: openPrs(env),
      });
    case 'sweep':
      for (const n of sweepTargets(databases(env), need(env, 'PRODUCT'), openPrs(env))) out(String(n));
      return null;
    default:
      return USAGE;
  }
}

export function main(
  args: string[],
  env: Env = process.env,
  io: { out: (line: string) => void; error: (line: string) => void } = {
    out: (line) => void process.stdout.write(`${line}\n`),
    error: (line) => void process.stderr.write(`${line}\n`),
  },
): number {
  let problem: string | null;
  try {
    problem = run(args, env, io.out);
  } catch (error) {
    problem = (error as Error).message;
  }
  if (problem === null) return 0;
  io.error(`::error title=preview::${problem}`);
  return 1;
}

await runIfEntry(import.meta.url, main);
