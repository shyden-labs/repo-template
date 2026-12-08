/**
 * The rules behind every pull request's DEV preview (shyden-labs/repo-template#312; the v0.2.0 design, goal 2).
 * Each preview is a Cloudflare Workers Preview `t<n>` under the DEV Worker `<product>-dev`, with its own D1
 * database `<product>-dev-t<n>`. `n` is the ticket in the title's closing `(Refs ...)`, or a Dependabot pull
 * request's own number (GitHub numbers issues and pull requests in one sequence, so the two never collide).
 * The workflows (deploy-preview.yml, teardown-preview.yml, sweep-previews.yml) call it:
 *
 *   node scripts/preview.ts number                          env TITLE, AUTHOR, PR_NUMBER; prints n
 *   node scripts/preview.ts check                           env PRODUCT, N, PR_NUMBER, CAP, OPEN_PRS, DATABASES
 *   node scripts/preview.ts config <base> <database id> [binding]   env PRODUCT, N; writes wrangler.preview.json
 *   node scripts/preview.ts sweep                           env PRODUCT, OPEN_PRS, DATABASES; prints each n to remove
 *
 * OPEN_PRS is `gh pr list --json number,title,author`; DATABASES is `wrangler d1 list --json`.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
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

/**
 * The project's own Wrangler config with this preview's database bound in its `previews` block and preview
 * URLs on (the DEV Worker's previews answer on workers.dev, behind the Access check).
 */
export function previewConfig(
  base: Record<string, unknown>,
  product: string,
  n: number,
  databaseId: string,
  binding = 'DB',
): Record<string, unknown> {
  const previews = (base['previews'] ?? {}) as Record<string, unknown>;
  return {
    ...base,
    preview_urls: true,
    previews: {
      ...previews,
      d1_databases: [{ binding, database_name: databaseName(product, n), database_id: databaseId }],
    },
  };
}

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

/** A Wrangler JSONC config read as JSON: line and block comments and trailing commas dropped, strings kept. */
export function parseJsonc(text: string): Record<string, unknown> {
  const json = text.replaceAll(/("(?:\\.|[^"\\])*")|\/\/[^\n]*|\/\*[\s\S]*?\*\/|,(\s*[}\]])/g, (_m, str, close) =>
    str === undefined ? ((close as string | undefined) ?? '') : (str as string),
  );
  const value: unknown = JSON.parse(json);
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error('the Wrangler config is not a JSON object');
  return value as Record<string, unknown>;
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

function openPrs(env: Env): OpenPr[] {
  const list = JSON.parse(need(env, 'OPEN_PRS')) as { number: number; title: string; author: { login: string } }[];
  return list.map((pr) => ({ number: pr.number, title: pr.title, author: pr.author.login }));
}

const databases = (env: Env): string[] => (JSON.parse(need(env, 'DATABASES')) as { name: string }[]).map((d) => d.name);

const USAGE = 'usage: node scripts/preview.ts number | check | config <base config> <database id> [binding] | sweep';

function run(args: string[], env: Env, out: (line: string) => void): string | null {
  const [command, ...rest] = args;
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
    case 'config': {
      const [base, databaseId, binding] = rest;
      if (base === undefined || databaseId === undefined) return USAGE;
      const config = previewConfig(parseJsonc(readFileSync(base, 'utf8')), need(env, 'PRODUCT'), count(env, 'N'), databaseId, binding);
      writeFileSync(join(dirname(base), 'wrangler.preview.json'), `${JSON.stringify(config, null, 2)}\n`);
      return null;
    }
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
