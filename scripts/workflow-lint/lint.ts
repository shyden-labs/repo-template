/**
 * Checks GitHub Actions workflows and action files (shyden-labs/repo-template#292): GitHub's own checker,
 * `@actions/languageservice`, validates each file, every diagnostic failing the run, warnings included; then
 * each bash or sh `run:` script goes to shellcheck, every `${{ }}` replaced by a plain word first. Each finding
 * names its file and line. Run through its bundle, since the checker imports JSON in a way Node refuses:
 *
 *   npm run workflow-lint -- <file or folder>...
 *
 * A folder is read for every .yml and .yaml file in it, its subfolders included. A `$/` or `./` reusable workflow
 * or action is read from the repository; a remote one once per run, through the authenticated contents API when
 * GITHUB_TOKEN is set and from raw.githubusercontent.com when not, where a failed read is tried 5 times with
 * exponential backoff and jitter (about 5 minutes) and then fails the run naming it. Known gap (measured 2026-12-07): the checker does not flag `matrix.*` in a job with no matrix.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { validate, type ActionsMetadataProvider } from '@actions/languageservice';
import { TextDocument } from 'vscode-languageserver-textdocument';
import { isMap, isScalar, isSeq, LineCounter, parse, parseDocument, Scalar, type YAMLMap } from 'yaml';
import { runIfEntry } from '../cli.ts';
import { toolPath } from '../tools.ts';

const RAW = 'https://raw.githubusercontent.com';
const API = 'https://api.github.com';

/** A file in a repository on GitHub at a ref. */
interface Remote {
  owner: string;
  repo: string;
  ref: string;
  path: string;
}

/**
 * Where a remote file is read, and how. With the job's token, through the authenticated contents API, whose rate
 * limit is higher than an unauthenticated download's ("Rate limits for the REST API"); the raw media type answers
 * the file itself. With none, from raw.githubusercontent.com (shyden-labs/repo-template#486).
 */
function locate(file: Remote): { url: string; init?: RequestInit } {
  const token = process.env.GITHUB_TOKEN;
  if (!token) return { url: [RAW, file.owner, file.repo, file.ref, file.path].join('/') };
  return {
    url: `${API}/repos/${file.owner}/${file.repo}/contents/${file.path}?ref=${file.ref}`,
    init: {
      headers: { Accept: 'application/vnd.github.raw+json', Authorization: `Bearer ${token}`, 'X-GitHub-Api-Version': '2022-11-28' },
    },
  };
}

/** Replaces each `${{ }}` with a plain word shellcheck reads as text, keeping every line where it was. */
export function placeholdExpressions(script: string): string {
  return script.replace(/\$\{\{[\s\S]*?\}\}/g, (expression) => `GHA_EXPR${'\n'.repeat(expression.split('\n').length - 1)}`);
}

/** Reads a remote file: its URL and text, the text undefined on a 404. */
type Read = (file: Remote) => Promise<{ url: string; text: string | undefined }>;

const TRIES = 5;
/** The first pause; each next one doubles: 20, 40, 80 and 160 s, so an outage of 5 minutes passes. */
const FIRST_PAUSE_MS = 20_000;
/** The most added to a pause at random, as a share of it. */
const JITTER = 0.25;

/** One read: the text, undefined on a 404, or why it failed, as `HTTP 503` or the error's message. */
async function readOnce(url: string, init: RequestInit | undefined): Promise<{ text?: string | undefined; failed?: string }> {
  try {
    const answer = await (init === undefined ? fetch(url) : fetch(url, init));
    if (answer.ok) return { text: await answer.text() };
    if (answer.status === 404) return {};
    return { failed: `HTTP ${answer.status}` };
  } catch (error) {
    return { failed: (error as Error).message };
  }
}

/**
 * A reader for one run. A failed read is a failed download, so it is tried again (Shyden, 2026-12-13), 5 times with
 * exponential backoff and jitter (AWS Builders' Library, "Timeouts, retries, and backoff with jitter";
 * shyden-labs/repo-template#486), each failed try named as a warning, and throws naming the URL, the cause and the
 * tries after the last; a 404 is an answer, not tried again. Each URL is read once and its answer reused
 * (shyden-labs/repo-template#471).
 */
function reader(pause: (ms: number) => Promise<unknown>, random: () => number): Read {
  const answers = new Map<string, Promise<string | undefined>>();
  const tryRead = async (url: string, init: RequestInit | undefined): Promise<string | undefined> => {
    let failed = '';
    for (let attempt = 1; attempt <= TRIES; attempt++) {
      if (attempt > 1) {
        const base = FIRST_PAUSE_MS * 2 ** (attempt - 2);
        await pause(base + Math.round(base * JITTER * random()));
      }
      const result = await readOnce(url, init);
      if (result.failed === undefined) return result.text;
      failed = result.failed;
      const answered = failed.startsWith('HTTP ') ? `answered ${failed}` : `failed: ${failed}`;
      process.stdout.write(`::warning::reading ${url} ${answered}, try ${attempt} of ${TRIES}\n`);
    }
    throw new Error(`${url} could not be read (${failed} after ${TRIES} tries)`);
  };
  return async (file) => {
    const { url, init } = locate(file);
    let answer = answers.get(url);
    if (answer === undefined) {
      answer = tryRead(url, init);
      answers.set(url, answer);
    }
    return { url, text: await answer };
  };
}

/** The first of action.yml and action.yaml found in a remote folder. */
async function fetchActionFile(read: Read, folder: Omit<Remote, 'path'> & { path?: string }): Promise<string | undefined> {
  const at = (name: string) => ({ ...folder, path: folder.path === undefined ? name : `${folder.path}/${name}` });
  return (await read(at('action.yml'))).text ?? (await read(at('action.yaml'))).text;
}

/**
 * Reads a remote action's action.yml. The checker swallows an error thrown here and checks nothing, so a failed
 * read is kept in `failures`, which fail the file (measured 2026-12-08: an HTTP 503 otherwise passed).
 */
function actionsMetadataProvider(read: Read, failures: string[]): ActionsMetadataProvider {
  return {
    async fetchActionMetadata(action) {
      const folder = {
        owner: action.owner,
        repo: action.name,
        ref: action.ref,
        ...(action.path === undefined ? {} : { path: action.path }),
      };
      try {
        const text = await fetchActionFile(read, folder);
        return text === undefined ? undefined : (parse(text) as Awaited<ReturnType<ActionsMetadataProvider['fetchActionMetadata']>>);
      } catch (error) {
        failures.push((error as Error).message);
        return undefined;
      }
    },
  };
}

/**
 * Reads a `./` or `$/` file from the repository, and a remote one from its repository on GitHub. The checker turns a
 * throw here into "Unable to find reusable workflow", so a failed read is also kept in `failures`, which name the cause
 * (shyden-labs/repo-template#486).
 */
const fileProvider = (read: Read, failures: string[]) => ({
  async getFileContent(ref: { path: string } | { owner: string; repository: string; path: string; version: string }) {
    if (!('repository' in ref)) return { name: ref.path, content: readFileSync(ref.path, 'utf8') };
    let answer: Awaited<ReturnType<Read>>;
    try {
      answer = await read({ owner: ref.owner, repo: ref.repository, ref: ref.version, path: ref.path });
    } catch (error) {
      failures.push((error as Error).message);
      throw error;
    }
    if (answer.text === undefined) throw new Error(`no file at ${answer.url}`);
    return { name: answer.url, content: answer.text };
  },
});

interface RunStep {
  /** Where the finding is reported: `job build, step 2` or `action, step go`. */
  where: string;
  shell: 'bash' | 'sh';
  script: string;
  /** The line in the file of the script's first line. */
  firstLine: number;
}

const str = (map: YAMLMap | undefined, ...path: string[]): string | undefined => {
  const value: unknown = map?.getIn(path);
  return typeof value === 'string' ? value : undefined;
};

/** Every bash or sh `run:` step of a workflow's jobs, or of a composite action. */
function runSteps(text: string): RunStep[] {
  const lines = new LineCounter();
  const doc = parseDocument(text, { lineCounter: lines });
  const root = isMap(doc.contents) ? doc.contents : undefined;
  const found: RunStep[] = [];
  const collect = (steps: unknown, label: string, fallbackShell: string | undefined) => {
    if (!isSeq(steps)) return;
    steps.items.forEach((step, index) => {
      if (!isMap(step)) return;
      const run = step.get('run', true);
      if (!isScalar(run) || typeof run.value !== 'string' || !run.range) return;
      // `bash -e {0}` runs bash: the first word names the shell. Only bash and sh go to shellcheck.
      const shell = (str(step, 'shell') ?? fallbackShell)?.split(' ')[0];
      if (shell !== 'bash' && shell !== 'sh') return;
      const block = run.type === Scalar.BLOCK_LITERAL || run.type === Scalar.BLOCK_FOLDED;
      found.push({
        where: `${label}, step ${str(step, 'name') ?? str(step, 'id') ?? String(index + 1)}`,
        shell,
        script: run.value,
        firstLine: lines.linePos(run.range[0]).line + (block ? 1 : 0),
      });
    });
  };
  const jobs = root?.get('jobs');
  if (isMap(jobs)) {
    for (const pair of jobs.items) {
      if (!isMap(pair.value)) continue;
      const shell = str(pair.value, 'defaults', 'run', 'shell') ?? str(root, 'defaults', 'run', 'shell') ?? 'bash';
      collect(pair.value.get('steps', true), `job ${String(pair.key)}`, shell);
    }
  }
  collect(root?.getIn(['runs', 'steps'], true), 'action', undefined);
  return found;
}

interface ShellcheckComment {
  line: number;
  level: string;
  code: number;
  message: string;
}

/** Shellcheck's findings on one step, each placed on its line in the file. */
function shellcheckStep(file: string, step: RunStep): string[] {
  const at = (line: number) => `${file}:${step.firstLine + line - 1}: ${step.where}`;
  const result = spawnSync(toolPath('shellcheck'), ['--format=json1', `--shell=${step.shell}`, '-'], {
    input: placeholdExpressions(step.script),
    encoding: 'utf8',
  });
  if (result.status !== 0 && result.status !== 1) {
    return [`${at(1)}: shellcheck exited ${String(result.status)}: ${result.error?.message ?? result.stderr}`];
  }
  const { comments } = JSON.parse(result.stdout) as { comments: ShellcheckComment[] };
  return comments.map((c) => `${at(c.line)}: SC${c.code} (${c.level}): ${c.message}`);
}

/** A diagnostic's message as plain text: the checker types it as a string or as marked-up content. */
function messageText(message: string | { kind: string; value: string }): string {
  return typeof message === 'string' ? message : message.value;
}

/** Every finding in one file. */
async function lintFile(read: Read, file: string): Promise<string[]> {
  const text = readFileSync(file, 'utf8');
  const failures: string[] = [];
  const diagnostics = await validate(TextDocument.create(file, 'yaml', 1, text), {
    fileProvider: fileProvider(read, failures),
    actionsMetadataProvider: actionsMetadataProvider(read, failures),
  });
  // A failed read already names why the checker could not find the reusable workflow.
  const shown =
    failures.length === 0 ? diagnostics : diagnostics.filter((d) => !messageText(d.message).startsWith('Unable to find reusable workflow'));
  const findings = [
    ...failures.map((failure) => `${file}: ${failure}`),
    ...shown.map((d) => `${file}:${d.range.start.line + 1}:${d.range.start.character + 1}: ${messageText(d.message)}`),
  ];
  for (const step of runSteps(text)) {
    findings.push(...shellcheckStep(file, step));
  }
  const lock = lockFinding(file);
  if (lock !== undefined) findings.push(lock);
  return findings;
}

/**
 * A workflow its folder's actions.lock does not list: GitHub's "Require lockfile" policy will not start it, even
 * with no `uses:`, and then no job runs to say why (shyden-labs/repo-template#364). Only a workflow directly in a
 * `.github/workflows/` folder that holds a lockfile is checked; the lockfile's keys are repository paths.
 */
function lockFinding(file: string): string | undefined {
  const folder = dirname(file);
  if (!folder.endsWith('.github/workflows')) return undefined;
  const lockfile = join(folder, 'actions.lock');
  if (!existsSync(lockfile)) return undefined;
  const listed = (parse(readFileSync(lockfile, 'utf8')) as { workflows?: Record<string, unknown> }).workflows ?? {};
  const key = `.github/workflows/${basename(file)}`;
  return key in listed ? undefined : `${file}: not in ${lockfile}, so GitHub will not start it; run gh actions-lock`;
}

/** The files a path names: the file itself, or each .yml and .yaml file under a folder. */
function filesOf(path: string): string[] {
  if (!statSync(path).isDirectory()) return [path];
  return readdirSync(path, { recursive: true, encoding: 'utf8' })
    .filter((name) => /\.ya?ml$/.test(name))
    .map((name) => join(path, name))
    .sort((a, b) => a.localeCompare(b));
}

/** Every finding in the files, in their order; a file whose check throws is one finding naming the error. */
async function lintFiles(read: Read, files: string[]): Promise<string[]> {
  const results = await Promise.all(
    files.map(async (file) => {
      try {
        return await lintFile(read, file);
      } catch (error) {
        return [`${file}: ${(error as Error).message}`];
      }
    }),
  );
  return results.flat();
}

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`;

export async function main(
  args: string[],
  pause: (ms: number) => Promise<unknown> = sleep,
  random: () => number = Math.random,
): Promise<number> {
  const say = (line: string) => process.stdout.write(`${line}\n`);
  if (args.length === 0) {
    say('usage: npm run workflow-lint -- <file or folder>...');
    return 1;
  }
  const files: string[] = [];
  const missing: string[] = [];
  for (const path of args) {
    if (!existsSync(path)) {
      missing.push(`${path}: no such file or folder`);
      continue;
    }
    const found = filesOf(path);
    if (found.length === 0) {
      say(`workflow-lint: no workflow or action file in ${path}`);
      return 1;
    }
    files.push(...found);
  }
  const findings = [...missing, ...(await lintFiles(reader(pause, random), files))];
  findings.forEach(say);
  say(
    findings.length === 0 ? `workflow-lint: ${plural(files.length, 'file')} clean` : `workflow-lint: ${plural(findings.length, 'finding')}`,
  );
  return findings.length === 0 ? 0 : 1;
}

await runIfEntry(import.meta.url, main);
