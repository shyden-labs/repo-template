import { createHash } from 'node:crypto';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

/**
 * The template's Node download (shyden-labs/repo-template#415): the real script, downloading over real HTTP from
 * a local server standing in for nodejs.org. A failed download is tried again inside its own step, a pause apart,
 * each failure named, and fails at a stated limit (Shyden, 2026-12-13).
 */
const VERSION = '26.15.1';
const FILE = `node-v${VERSION}-linux-x64.tar.gz`;

let work: string;
let tarball: Buffer;
let sums: string;
let server: Server;
let requests: string[];
/** How many tarball requests are refused before one is served. */
let refusals: number;

interface Result {
  code: number | null;
  output: string;
}

function fetchNode(os = 'Linux'): Promise<Result> {
  const child = spawn('bash', ['.github/actions/fetch-node/fetch-node.sh', VERSION], {
    env: {
      PATH: process.env['PATH'],
      RUNNER_TOOL_CACHE: join(work, 'tools'),
      RUNNER_TEMP: work,
      RUNNER_OS: os,
      RUNNER_ARCH: 'X64',
      NODE_DIST: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
      NODE_DOWNLOAD_PAUSE: '0',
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

const installed = (): string => join(work, 'tools', 'node', VERSION, 'x64');
const downloads = (): number => requests.filter((url) => url.endsWith(FILE)).length;

beforeEach(async () => {
  work = mkdtempSync(join(tmpdir(), 'fetch-node-'));
  const folder = `node-v${VERSION}-linux-x64`;
  mkdirSync(join(work, folder, 'bin'), { recursive: true });
  writeFileSync(join(work, folder, 'bin', 'node'), 'stand-in');
  execFileSync('tar', ['-czf', FILE, folder], { cwd: work });
  tarball = readFileSync(join(work, FILE));
  sums = `${'0'.repeat(64)}  node-v${VERSION}.pkg\n${createHash('sha256').update(tarball).digest('hex')}  ${FILE}\n`;
  requests = [];
  refusals = 0;
  server = createServer((request, response) => {
    requests.push(request.url ?? '');
    if (request.url === `/v${VERSION}/SHASUMS256.txt`) response.end(sums);
    else if (request.url === `/v${VERSION}/${FILE}` && refusals-- <= 0) response.end(tarball);
    else response.writeHead(503).end();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
});

afterEach(async () => {
  await new Promise((resolve) => server.close(resolve));
  rmSync(work, { recursive: true, force: true });
});

describe('fetch-node.sh', () => {
  it("downloads Apple's build on a macOS runner (shyden-labs/repo-template#442)", async () => {
    const { output } = await fetchNode('macOS');
    expect(requests).toContain(`/v${VERSION}/node-v${VERSION}-darwin-x64.tar.gz`);
    expect(requests).not.toContain(`/v${VERSION}/${FILE}`);
    expect(output).not.toContain('command not found');
  });

  it('refuses a system it has no build for, by name', async () => {
    const { code, output } = await fetchNode('Windows');
    expect(code).toBe(1);
    expect(output).toContain('::error title=fetch-node::No Node build for a Windows runner');
    expect(requests).toEqual([]);
  });

  it('names a failed download, tries again, and leaves Node where setup-node looks', async () => {
    refusals = 1;
    const { code, output } = await fetchNode();
    expect(output).toContain(`::warning title=fetch-node::Downloading Node ${VERSION}, try 1 of 3, failed`);
    expect(code).toBe(0);
    expect(downloads()).toBe(2);
    expect(readFileSync(join(installed(), 'bin', 'node'), 'utf8')).toBe('stand-in');
    expect(existsSync(`${installed()}.complete`)).toBe(true);
  });

  it('fails after the third try, naming the limit, and leaves nothing behind', async () => {
    refusals = 99;
    const { code, output } = await fetchNode();
    expect(code).toBe(1);
    expect(output).toContain(`::error title=fetch-node::Node ${VERSION} could not be downloaded in 3 tries`);
    expect(downloads()).toBe(3);
    expect(existsSync(`${installed()}.complete`)).toBe(false);
  });

  it('refuses a download whose SHA-256 is not the published one', async () => {
    sums = `${'0'.repeat(64)}  ${FILE}\n`;
    const { code, output } = await fetchNode();
    expect(code).toBe(1);
    expect(output).toContain('is not the published SHA-256');
    expect(existsSync(`${installed()}.complete`)).toBe(false);
  });

  it('downloads nothing when this version is already there', async () => {
    mkdirSync(installed(), { recursive: true });
    writeFileSync(`${installed()}.complete`, '');
    const { code, output } = await fetchNode();
    expect(output).toContain(`Node ${VERSION} is already in the tool cache`);
    expect(code).toBe(0);
    expect(requests).toEqual([]);
  });
});
