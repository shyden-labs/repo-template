import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { accessSync, constants, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { Server as HttpsServer } from 'node:https';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { httpsStandIn } from './https-stand-in.ts';

/**
 * The lockfile checker's download (shyden-labs/repo-template#449): the real script, over real HTTPS, from a local
 * server standing in for GitHub, refusing a redirect to plain HTTP (shyden-labs/repo-template#480). GitHub's own action gave up at the first HTTP 403. A failed download is tried
 * again inside its own step, a pause apart, each failure named, up to a stated limit (Shyden, 2026-12-13).
 */
const VERSION = 'v0.5.1';
const PROGRAM = Buffer.from('stand-in program');
const DIGEST = createHash('sha256').update(PROGRAM).digest('hex');
const LATEST = '/repos/github/gh-actions-lock/releases/latest';
const ASSET = `/github/gh-actions-lock/releases/download/${VERSION}/linux-amd64`;

let work: string;
let server: HttpsServer;
let certificate: string;
/** A plain-HTTP server serving the program, and what it was asked for. */
let plain: Server;
let plainRequests: string[];
/** When set, the HTTPS server redirects the download to this address. */
let redirectTo: string | null;
let requests: { url: string; token: string | undefined }[];
/** How many requests for each address are refused, as GitHub did, before one is served. */
let refusals: Record<string, number>;
let published: string | null;

interface Result {
  code: number | null;
  output: string;
}

const address = (): string => `https://127.0.0.1:${(server.address() as AddressInfo).port}`;
const installed = (): string => join(work, 'tools', 'gh-actions-lock', VERSION, 'gh-actions-lock');
const outputs = (): string => readFileSync(join(work, 'outputs'), 'utf8');
const asked = (url: string): number => requests.filter((request) => request.url === url).length;

function run(...args: string[]): Promise<Result> {
  const child = spawn('bash', ['.github/actions/fetch-actions-lock/fetch-actions-lock.sh', ...args], {
    env: {
      PATH: process.env['PATH'],
      RUNNER_TOOL_CACHE: join(work, 'tools'),
      RUNNER_TEMP: work,
      GITHUB_OUTPUT: join(work, 'outputs'),
      GITHUB_API_URL: address(),
      GITHUB_SERVER_URL: address(),
      GH_TOKEN: 'stand-in-token',
      LOCK_DOWNLOAD_PAUSE: '0',
      CURL_CA_BUNDLE: certificate,
    },
  });
  let output = '';
  child.stdout.on('data', (chunk: Buffer) => (output += chunk.toString()));
  child.stderr.on('data', (chunk: Buffer) => (output += chunk.toString()));
  return new Promise((resolve) =>
    child.on('close', (code) => {
      resolve({ code, output });
    }),
  );
}

beforeEach(async () => {
  work = mkdtempSync(join(tmpdir(), 'fetch-actions-lock-'));
  writeFileSync(join(work, 'outputs'), '');
  requests = [];
  refusals = {};
  published = `sha256:${DIGEST}`;
  plainRequests = [];
  redirectTo = null;
  ({ server, certificate } = await httpsStandIn(work, (request, response) => {
    const url = request.url ?? '';
    requests.push({ url, token: request.headers.authorization });
    const left = refusals[url] ?? 0;
    refusals[url] = left - 1;
    if (left > 0) response.writeHead(403).end();
    else if (url === ASSET && redirectTo !== null) response.writeHead(302, { location: `${redirectTo}${url}` }).end();
    else if (url === LATEST) response.end(JSON.stringify({ tag_name: VERSION, assets: [{ name: 'linux-amd64', digest: published }] }));
    else if (url === ASSET) response.end(PROGRAM);
    else response.writeHead(404).end();
  }));
  plain = createServer((request, response) => {
    plainRequests.push(request.url ?? '');
    response.end(PROGRAM);
  });
  await new Promise<void>((resolve) => plain.listen(0, '127.0.0.1', resolve));
});

afterEach(async () => {
  await new Promise((resolve) => server.close(resolve));
  await new Promise((resolve) => plain.close(resolve));
  rmSync(work, { recursive: true, force: true });
});

describe('fetch-actions-lock.sh find', () => {
  it('names a refused answer, asks again, and gives the version and its published SHA-256', async () => {
    refusals = { [LATEST]: 1 };
    const { code, output } = await run('find');
    expect(output).toContain("::warning title=fetch-actions-lock::Reading gh-actions-lock's latest release, try 1 of 3, failed");
    expect(code).toBe(0);
    expect(asked(LATEST)).toBe(2);
    expect(outputs()).toBe(`version=${VERSION}\ndigest=${DIGEST}\n`);
  });

  it('fails after the third refusal, naming the address', async () => {
    refusals = { [LATEST]: 99 };
    const { code, output } = await run('find');
    expect(code).toBe(1);
    expect(output).toContain(`::error title=fetch-actions-lock::${address()}${LATEST} could not be read in 3 tries`);
    expect(asked(LATEST)).toBe(3);
    expect(outputs()).toBe('');
  });

  it('refuses a release that publishes no SHA-256', async () => {
    published = null;
    const { code, output } = await run('find');
    expect(code).toBe(1);
    expect(output).toContain(`::error title=fetch-actions-lock::gh-actions-lock ${VERSION} publishes no SHA-256 for linux-amd64`);
    expect(outputs()).toBe('');
  });
});

describe('fetch-actions-lock.sh download', () => {
  it('names a refused download, tries again, and leaves a program that can run', async () => {
    refusals = { [ASSET]: 1 };
    const { code, output } = await run('download', VERSION, DIGEST);
    expect(output).toContain(`::warning title=fetch-actions-lock::Downloading gh-actions-lock ${VERSION}, try 1 of 3, failed`);
    expect(code).toBe(0);
    expect(asked(ASSET)).toBe(2);
    expect(readFileSync(installed())).toEqual(PROGRAM);
    expect(() => {
      accessSync(installed(), constants.X_OK);
    }).not.toThrow();
  });

  it('sends the token to no download address', async () => {
    await run('download', VERSION, DIGEST);
    expect(requests).toEqual([{ url: ASSET, token: undefined }]);
  });

  it('fails after the third refusal, naming the address, and leaves nothing behind', async () => {
    refusals = { [ASSET]: 99 };
    const { code, output } = await run('download', VERSION, DIGEST);
    expect(code).toBe(1);
    expect(output).toContain(`::error title=fetch-actions-lock::${address()}${ASSET} could not be downloaded in 3 tries`);
    expect(asked(ASSET)).toBe(3);
    expect(existsSync(installed())).toBe(false);
  });

  it('refuses a download whose SHA-256 is not the published one', async () => {
    const { code, output } = await run('download', VERSION, '0'.repeat(64));
    expect(code).toBe(1);
    expect(output).toContain(`linux-amd64 has SHA-256 ${DIGEST}, which is not the published SHA-256 ${'0'.repeat(64)}`);
    expect(existsSync(installed())).toBe(false);
  });

  it('downloads nothing when the cache held the published program', async () => {
    mkdirSync(dirname(installed()), { recursive: true });
    writeFileSync(installed(), PROGRAM);
    const { code, output } = await run('download', VERSION, DIGEST);
    expect(output).toContain(`gh-actions-lock ${VERSION} is already in the tool cache`);
    expect(code).toBe(0);
    expect(requests).toEqual([]);
  });

  it('replaces a cached program that is not the published one', async () => {
    mkdirSync(dirname(installed()), { recursive: true });
    writeFileSync(installed(), 'something else');
    const { code } = await run('download', VERSION, DIGEST);
    expect(code).toBe(0);
    expect(asked(ASSET)).toBe(1);
    expect(readFileSync(installed())).toEqual(PROGRAM);
  });

  it('refuses a redirect to plain HTTP and leaves nothing behind', async () => {
    redirectTo = `http://127.0.0.1:${(plain.address() as AddressInfo).port}`;
    const { code, output } = await run('download', VERSION, DIGEST);
    expect(code).toBe(1);
    expect(output).toContain(`::error title=fetch-actions-lock::${address()}${ASSET} could not be downloaded in 3 tries`);
    expect(plainRequests).toEqual([]);
    expect(existsSync(installed())).toBe(false);
  });
});
