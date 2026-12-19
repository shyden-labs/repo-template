/**
 * The Chrome Web Store client of the browser-extension kind (shyden-labs/repo-template#318, Task B1).
 *
 *   node scripts/chrome-web-store.ts upload   --item <id> --version <x.y.z> [--dry-run]
 *   node scripts/chrome-web-store.ts status   --item <id> --version <x.y.z> [--dry-run]
 *   node scripts/chrome-web-store.ts rollback --item <id> --to <x.y.z> --reason <text> [--dry-run]
 *
 * One `test` or `prod` among the arguments is accepted and changes nothing: the entry workflows run
 * `npm run deploy:release -- test`, and npm appends the name (shyden-labs/repo-template#416).
 *
 * Only the store's API V2 is used. Each endpoint and field is recorded, with the page it came from, in the
 * Task B0 comment on shyden-labs/repo-template#318. It reads these variables:
 * - `CWS_PUBLISHER_ID`: from the dashboard's Publisher > Settings.
 * - `CWS_ACCESS_TOKEN`: the short-lived token google-github-actions/auth mints, by Workload Identity
 *   Federation, for the service account linked in the dashboard. There is no refresh token or key file.
 * - `BUILD`: the package, either a `.zip` or, when verified uploads are on, a signed `.crx`.
 *
 * `upload` checks that the manifest's version matches `--version`. It refuses while an earlier submission is
 * still in review, then uploads and publishes (`DEFAULT_PUBLISH`, `blockOnWarnings`). `status` is the smoke:
 * it passes while the version is in review, staged or live, and fails otherwise. `rollback` puts the previous
 * version live again under a new, higher version number, which the API requires. Each refusal prints one
 * `::error title=chrome-web-store::` line and exits 1.
 */
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { inflateRawSync } from 'node:zlib';
import { runIfEntry } from './cli.ts';

export const USAGE =
  'usage: node scripts/chrome-web-store.ts <upload|status|rollback> --item <id> [--version <x.y.z>] [--to <x.y.z> --reason <text>] [--dry-run]';

/** What a run reads, prints and waits on, so a test can stand each in. */
export interface Io {
  readFile(path: string): Buffer;
  say(line: string): void;
  sleep(ms: number): Promise<void>;
}

type Env = Record<string, string | undefined>;

const API = 'https://chromewebstore.googleapis.com';
/** While the store processes an upload it is asked again every 10 s, for at most 300 s. */
const POLL_MS = 10_000;
const POLL_LIMIT = 30;
const FLAGS_WITH_VALUES = new Set(['--item', '--version', '--to', '--reason']);
/** The ItemState values a smoke passes on: in review, staged, or live to everyone or to testers. */
const HEALTHY = new Set(['PENDING_REVIEW', 'STAGED', 'PUBLISHED', 'PUBLISHED_TO_TESTERS']);
const ZIP_END = 0x06054b50;

/** A refusal: the run ends with its message as the one error line. */
class Refusal extends Error {}

interface Revision {
  state?: string;
  distributionChannels?: { crxVersion?: string }[];
}

interface ItemStatus {
  publishedItemRevisionStatus?: Revision;
  submittedItemRevisionStatus?: Revision;
  lastAsyncUploadState?: string;
  takenDown?: boolean;
}

interface Args {
  command: string | undefined;
  flags: Map<string, string>;
  dryRun: boolean;
}

function parseArgs(argv: string[]): Args {
  const flags = new Map<string, string>();
  let dryRun = false;
  let environment: string | undefined;
  for (let i = 1; i < argv.length; i++) {
    const arg = argv[i] as string;
    if (arg === '--dry-run') {
      dryRun = true;
    } else if (FLAGS_WITH_VALUES.has(arg)) {
      const value = argv[i + 1];
      if (value === undefined) throw new Refusal(`${arg} needs a value`);
      flags.set(arg, value);
      i++;
    } else if (environment === undefined && (arg === 'test' || arg === 'prod')) {
      environment = arg;
    } else {
      throw new Refusal(USAGE);
    }
  }
  return { command: argv[0], flags, dryRun };
}

function flag(args: Args, name: string): string {
  const value = args.flags.get(name);
  if (value === undefined) throw new Refusal(`${String(args.command)} needs ${name}`);
  return value;
}

function variable(env: Env, name: string): string {
  const value = env[name];
  if (value === undefined || value === '') throw new Refusal(`${name} is not set`);
  return value;
}

/** The zip inside a package: a zip as it is, or what follows a CRX3 file's header. */
function zipInside(bytes: Buffer, path: string): Buffer {
  if (bytes.subarray(0, 4).toString('latin1') !== 'Cr24') return bytes;
  if (bytes.length < 12 || bytes.readUInt32LE(4) !== 3) throw new Refusal(`${path} is not a zip or CRX3 package`);
  return bytes.subarray(12 + bytes.readUInt32LE(8));
}

/** Where the zip's end record starts, searching back past any archive comment; -1 when there is none. */
function endRecord(zip: Buffer): number {
  for (let at = zip.length - 22; at >= 0; at--) {
    if (zip.readUInt32LE(at) === ZIP_END) return at;
  }
  return -1;
}

/** The `version` in the package's manifest.json, found through the zip's central directory. */
function manifestVersion(bytes: Buffer, path: string): string {
  const zip = zipInside(bytes, path);
  const end = endRecord(zip);
  if (end < 0) throw new Refusal(`${path} is not a zip or CRX3 package`);
  let entry = zip.readUInt32LE(end + 16);
  for (let left = zip.readUInt16LE(end + 10); left > 0; left--) {
    const nameLength = zip.readUInt16LE(entry + 28);
    if (zip.toString('utf8', entry + 46, entry + 46 + nameLength) === 'manifest.json') {
      const local = zip.readUInt32LE(entry + 42);
      const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
      const stored = zip.subarray(start, start + zip.readUInt32LE(entry + 20));
      const raw = zip.readUInt16LE(entry + 10) === 8 ? inflateRawSync(stored) : stored;
      const { version } = JSON.parse(raw.toString('utf8')) as { version?: unknown };
      if (typeof version !== 'string') throw new Refusal(`${path}'s manifest.json has no version`);
      return version;
    }
    entry += 46 + nameLength + zip.readUInt16LE(entry + 30) + zip.readUInt16LE(entry + 32);
  }
  throw new Refusal(`${path} has no manifest.json`);
}

const versionOf = (revision: Revision | undefined): string | undefined => revision?.distributionChannels?.[0]?.crxVersion;

interface CallInit {
  method: string;
  headers?: Record<string, string>;
  body?: NonNullable<RequestInit['body']>;
}

/** One item of the store, reached with the run's token. */
class Store {
  private readonly name: string;
  private readonly auth: Record<string, string>;
  private readonly fetchFn: typeof fetch;

  constructor(args: Args, env: Env, fetchFn: typeof fetch) {
    this.name = `publishers/${variable(env, 'CWS_PUBLISHER_ID')}/items/${flag(args, '--item')}`;
    this.auth = { Authorization: `Bearer ${variable(env, 'CWS_ACCESS_TOKEN')}` };
    this.fetchFn = fetchFn;
  }

  /** A call to one method; a refusal names the method, the HTTP status and Google's message. */
  private async call(method: string, url: string, init: CallInit): Promise<unknown> {
    const response = await this.fetchFn(url, { ...init, headers: { ...this.auth, ...init.headers } });
    const text = await response.text();
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      body = undefined;
    }
    if (!response.ok) {
      const message = (body as { error?: { message?: string } } | undefined)?.error?.message ?? 'no error message';
      throw new Refusal(`${method} refused (HTTP ${response.status}): ${message}`);
    }
    return body;
  }

  async status(): Promise<ItemStatus> {
    return (await this.call('fetchStatus', `${API}/v2/${this.name}:fetchStatus`, { method: 'GET' })) ?? {};
  }

  async upload(bytes: Buffer, path: string): Promise<string | undefined> {
    const headers: Record<string, string> = path.endsWith('.crx')
      ? { 'X-Goog-Upload-Protocol': 'raw', 'X-Goog-Upload-File-Name': basename(path) }
      : {};
    const url = `${API}/upload/v2/${this.name}:upload`;
    const answer = (await this.call('upload', url, { method: 'POST', headers, body: bytes })) as { uploadState?: string };
    return answer.uploadState;
  }

  async publish(): Promise<string | undefined> {
    const answer = (await this.call('publish', `${API}/v2/${this.name}:publish`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ publishType: 'DEFAULT_PUBLISH', blockOnWarnings: true }),
    })) as { state?: string };
    return answer.state;
  }

  async rollback(targetCrxVersion: string, newVersion: string, reason: string): Promise<void> {
    await this.call('rollback', `${API}/v2/${this.name}:rollback`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ targetCrxVersion, newVersion, rollbackReason: reason }),
    });
  }
}

async function upload(args: Args, env: Env, fetchFn: typeof fetch, io: Io): Promise<void> {
  const version = flag(args, '--version');
  const path = variable(env, 'BUILD');
  const bytes = io.readFile(path);
  const found = manifestVersion(bytes, path);
  if (found !== version) throw new Refusal(`${path} holds manifest version ${found}, but the release is ${version}`);
  if (args.dryRun) {
    io.say(`chrome-web-store: dry run: ${path} holds version ${version}; nothing sent`);
    return;
  }
  const store = new Store(args, env, fetchFn);
  const submitted = (await store.status()).submittedItemRevisionStatus;
  if (submitted?.state === 'PENDING_REVIEW') {
    const pending = versionOf(submitted) ?? 'unknown';
    throw new Refusal(`version ${pending} is still in review; wait for it, or cancel it in the dashboard`);
  }
  let state = await store.upload(bytes, path);
  for (let asked = 0; state === 'IN_PROGRESS'; asked++) {
    if (asked === POLL_LIMIT) {
      const waited = (POLL_LIMIT * POLL_MS) / 1000;
      throw new Refusal(`the store was still processing the package after ${waited} s (last state ${state})`);
    }
    io.say(`chrome-web-store: the store is still processing the package; checking again in ${POLL_MS / 1000} s`);
    await io.sleep(POLL_MS);
    state = (await store.status()).lastAsyncUploadState;
  }
  if (state !== 'SUCCEEDED') throw new Refusal(`the store refused the package (upload state ${state ?? 'not given'})`);
  const published = (await store.publish()) ?? 'state not given';
  io.say(`chrome-web-store: version ${version} submitted (${published})`);
}

async function smoke(args: Args, env: Env, fetchFn: typeof fetch, io: Io): Promise<void> {
  const version = flag(args, '--version');
  if (args.dryRun) {
    io.say(`chrome-web-store: dry run: would check that version ${version} is in review or published; nothing sent`);
    return;
  }
  const item = await new Store(args, env, fetchFn).status();
  if (item.takenDown === true) throw new Refusal('the item is taken down; the reason is in the developer dashboard');
  const submitted = item.submittedItemRevisionStatus;
  const published = item.publishedItemRevisionStatus;
  const revision = [submitted, published].find((candidate) => versionOf(candidate) === version);
  if (revision === undefined) {
    const holds = `published ${versionOf(published) ?? 'none'}, submitted ${versionOf(submitted) ?? 'none'}`;
    throw new Refusal(`the store holds no revision of version ${version} (${holds})`);
  }
  const state = revision.state ?? 'in no state the store named';
  if (!HEALTHY.has(state)) throw new Refusal(`version ${version} is ${state}; the store's reason is in the developer dashboard`);
  io.say(`chrome-web-store: version ${version} is ${state}`);
}

/** The largest integer a manifest version may hold (developer.chrome.com/docs/extensions/reference/manifest/version). */
const VERSION_PART_MAX = 65535;

/**
 * The version a rollback republishes as: Google's rollback needs one higher than the live version (its
 * reference: "if the current published version is 1.1, the new version could be 1.1.1"), so a part is added,
 * or a fourth one raised; undefined when the fourth is already at its maximum.
 */
function versionAbove(live: string): string | undefined {
  const parts = live.split('.');
  if (parts.length < 4) return `${live}.1`;
  const fourth = Number(parts[3]);
  if (fourth >= VERSION_PART_MAX) return undefined;
  return [...parts.slice(0, 3), String(fourth + 1)].join('.');
}

async function rollback(args: Args, env: Env, fetchFn: typeof fetch, io: Io): Promise<void> {
  const target = flag(args, '--to');
  const reason = flag(args, '--reason');
  if (args.dryRun) {
    io.say(`chrome-web-store: dry run: would roll back to ${target}, republished above the live version; nothing sent`);
    return;
  }
  const store = new Store(args, env, fetchFn);
  const live = versionOf((await store.status()).publishedItemRevisionStatus);
  if (live === undefined) {
    throw new Refusal('nothing is published, so there is nothing to roll back; the item is left as the store holds it');
  }
  const newVersion = versionAbove(live);
  if (newVersion === undefined) {
    throw new Refusal(`no version above ${live} is left to republish as; roll back by hand in the developer dashboard`);
  }
  await store.rollback(target, newVersion, reason);
  io.say(`chrome-web-store: rolled back from ${live} to ${target}, now live as ${newVersion}`);
}

const COMMANDS = new Map([
  ['upload', upload],
  ['status', smoke],
  ['rollback', rollback],
]);

export async function run(argv: string[], env: Env, fetchFn: typeof fetch, io: Io): Promise<number> {
  try {
    const args = parseArgs(argv);
    const command = COMMANDS.get(String(args.command));
    if (command === undefined) throw new Refusal(USAGE);
    if (!args.flags.has('--item')) throw new Refusal('--item is required');
    await command(args, env, fetchFn, io);
    return 0;
  } catch (error) {
    if (!(error instanceof Refusal)) throw error;
    io.say(`::error title=chrome-web-store::${error.message}`);
    return 1;
  }
}

/** The real disk, stdout and clock. */
export const processIo: Io = {
  readFile: (path) => readFileSync(path),
  say: (line) => void process.stdout.write(`${line}\n`),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
};

export function main(args: string[]): Promise<number> {
  return run(args, process.env, fetch, processIo);
}

await runIfEntry(import.meta.url, main);
