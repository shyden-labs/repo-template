/**
 * The whole-tree dependency audit, honouring a dated exception the project owns (issue
 * shyden-labs/repo-template#464):
 *
 *   node scripts/npm-audit.ts
 *
 * Runs `npm audit --json` and fails on every advisory of level low or above, naming it, as
 * `npm audit --audit-level=low` did. An advisory is let through only when the project's
 * `audit-exceptions.json` lists it for that package and today is before its `expires` date, the first
 * day the exception no longer holds; Shyden approves each one, and its ticket says why. An expired
 * exception fails, naming its date and ticket, and so does one that matches no advisory any more.
 * With no file, nothing is excepted. A failed or unreadable audit fails closed, naming why.
 *
 * The file's shape is ShyDesk's (shyden-labs/shydesk#440):
 *   { "exceptions": [{ "advisory": "GHSA-…", "package": "<name>", "expires": "YYYY-MM-DD",
 *                      "ticket": "<owner/repo#N>", "why": "<reason>" }] }
 */
import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { runIfEntry } from './cli.ts';
import { toolPath } from './tools.ts';

export interface Exception {
  advisory: string;
  package: string;
  expires: string;
  ticket: string;
  why: string;
}

export interface Finding {
  advisory: string;
  package: string;
  severity: string;
  title: string;
}

export interface AuditOptions {
  /** The text of the project's audit-exceptions.json, when it has one. */
  exceptions?: string | undefined;
  /** Today's date, YYYY-MM-DD, in UTC. */
  today: string;
}

const FILE = 'audit-exceptions.json';
const GHSA = /^GHSA(?:-[23456789cfghjmpqrvwx]{4}){3}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** One advisory in a package's `via`, as npm audit (report version 2) gives it. */
interface Via {
  name: string;
  title: string;
  url: string;
  severity: string;
}

interface Report {
  error?: { code?: string; summary?: string };
  auditReportVersion?: number;
  vulnerabilities?: Record<string, { via?: unknown[] }>;
}

function isVia(via: unknown): via is Via {
  return typeof via === 'object' && via !== null && typeof (via as Via).url === 'string';
}

/** Each advisory of level low or above in an `npm audit --json` report, once each. */
export function findings(report: unknown): Finding[] {
  const { error, auditReportVersion, vulnerabilities } = report as Report;
  if (error !== undefined) {
    throw new Error(`npm audit failed: ${[error.code, error.summary].filter(Boolean).join(' ')}`);
  }
  if (auditReportVersion !== 2 || typeof vulnerabilities !== 'object') {
    throw new Error('This is not an npm audit report (version 2)');
  }
  const found = new Map<string, Finding>();
  for (const { via = [] } of Object.values(vulnerabilities)) {
    for (const advisory of via.filter(isVia)) {
      if (advisory.severity === 'info') continue;
      const id = advisory.url.slice(advisory.url.lastIndexOf('/') + 1);
      found.set(`${id} ${advisory.name}`, { advisory: id, package: advisory.name, severity: advisory.severity, title: advisory.title });
    }
  }
  return [...found.values()];
}

/** One exception, checked for every field; `where` names it in an error. */
function checked(entry: Partial<Exception>, where: string): Exception {
  const { advisory, package: name, expires, ticket, why } = entry;
  if (typeof advisory !== 'string' || !GHSA.test(advisory)) throw new Error(`${where}: advisory must be a GHSA id`);
  if (typeof name !== 'string' || name === '') throw new Error(`${where}: package must be named`);
  if (typeof expires !== 'string' || !DATE.test(expires)) throw new Error(`${where}: expires must be a date, YYYY-MM-DD`);
  if (typeof ticket !== 'string' || ticket === '') throw new Error(`${where}: ticket must be named`);
  if (typeof why !== 'string' || why === '') throw new Error(`${where}: why must be given`);
  return { advisory, package: name, expires, ticket, why };
}

/** The exceptions in an audit-exceptions.json. */
export function parseExceptions(text: string): Exception[] {
  const file = JSON.parse(text) as { exceptions?: unknown } | null;
  if (typeof file !== 'object' || file === null || Array.isArray(file) || !Array.isArray(file.exceptions)) {
    throw new Error(`${FILE} must be an object with an "exceptions" list`);
  }
  return (file.exceptions as Partial<Exception>[]).map((entry, index) => checked(entry, `${FILE}, exception ${String(index + 1)}`));
}

/** Every problem: each advisory no live exception covers, each expired exception and each unused one. */
export function judge(found: Finding[], exceptions: Exception[], today: string): string[] {
  const live = exceptions.filter((exception) => today < exception.expires);
  const covers = (exception: Exception, finding: Finding) =>
    exception.advisory === finding.advisory && exception.package === finding.package;
  const problems = found
    .filter((finding) => !live.some((exception) => covers(exception, finding)))
    .map((finding) => `${finding.advisory} in ${finding.package} (${finding.severity}): ${finding.title}`);
  for (const exception of exceptions) {
    const name = `the exception for ${exception.advisory} in ${exception.package}`;
    if (!live.includes(exception)) {
      problems.push(`${name} expired on ${exception.expires} (${exception.ticket})`);
    } else if (!found.some((finding) => covers(exception, finding))) {
      problems.push(`${name} matches no advisory: remove it (${exception.ticket})`);
    }
  }
  return problems;
}

function npmAudit(): Promise<{ output: string; status: string }> {
  return new Promise((resolve, reject) => {
    const npm = spawn(toolPath('npm'), ['audit', '--json'], { stdio: ['ignore', 'pipe', 'inherit'] });
    let output = '';
    npm.stdout.setEncoding('utf8').on('data', (chunk: string) => {
      output += chunk;
    });
    npm.on('error', (error) => {
      reject(new Error(`npm audit did not run: ${error.message}`));
    });
    // npm audit exits 1 whenever it finds an advisory, so the report, not the exit, is judged.
    npm.on('close', (status: number | null, signal: NodeJS.Signals | null) => {
      resolve({ output, status: String(status ?? signal) });
    });
  });
}

/** Runs `npm audit --json` and judges its report; resolves 0, or rejects naming every problem. */
export async function audit({ exceptions, today }: AuditOptions): Promise<number> {
  const allowed = exceptions === undefined ? [] : parseExceptions(exceptions);
  const { output, status } = await npmAudit();
  if (output.trim() === '') throw new Error(`npm audit printed no report (exit ${status})`);
  const found = findings(JSON.parse(output));
  for (const exception of allowed) {
    process.stdout.write(
      `Excepted until ${exception.expires}: ${exception.advisory} in ${exception.package} (${exception.ticket}): ${exception.why}\n`,
    );
  }
  const problems = judge(found, allowed, today);
  if (problems.length > 0) {
    throw new Error(`The dependency audit found ${String(problems.length)} problem(s):\n${problems.join('\n')}`);
  }
  process.stdout.write(`npm audit: ${String(found.length)} advisory(ies), every one excepted\n`);
  return 0;
}

export function main(): Promise<number> {
  return audit({
    exceptions: existsSync(FILE) ? readFileSync(FILE, 'utf8') : undefined,
    today: new Date().toISOString().slice(0, 10),
  });
}

await runIfEntry(import.meta.url, main);
