import { describe, it, expect } from 'vitest';
import { deflateRawSync } from 'node:zlib';
import { run, USAGE, type Io } from '../../scripts/chrome-web-store.ts';

/**
 * The Chrome Web Store client of the browser-extension kind (shyden-labs/repo-template#318, Task B1). Every
 * endpoint, body and field below comes from the store's V2 reference, recorded in the ticket's Task B0
 * comment (shyden-labs/repo-template#318, comment 7685869249). The store is a stand-in `fetch`; the package
 * is built in memory, so nothing here reaches a network or the disk.
 */

const PUBLISHER = 'pub-1';
const ITEM = 'abcdefghijklmnopabcdefghijklmnop';
const NAME = `publishers/${PUBLISHER}/items/${ITEM}`;
const API = 'https://chromewebstore.googleapis.com';
const STATUS_URL = `${API}/v2/${NAME}:fetchStatus`;
const UPLOAD_URL = `${API}/upload/v2/${NAME}:upload`;
const PUBLISH_URL = `${API}/v2/${NAME}:publish`;
const ROLLBACK_URL = `${API}/v2/${NAME}:rollback`;
const TOKEN = 'ya29.short-lived';
const ENV = { CWS_PUBLISHER_ID: PUBLISHER, CWS_ACCESS_TOKEN: TOKEN, BUILD: 'dist/extension.zip' };

/** A zip holding the given files, each deflated, as Chrome's packer writes them. */
function zip(files: Record<string, string>): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const data = deflateRawSync(Buffer.from(text));
    const size = Buffer.byteLength(text);
    const nameBytes = Buffer.from(name);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(size, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(size, 24);
    central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, nameBytes, data);
    centrals.push(central, nameBytes);
    offset += 30 + nameBytes.length + data.length;
  }
  const directory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 8);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

const extension = (version: string): Buffer =>
  zip({ 'background.js': 'chrome.runtime.id;', 'manifest.json': JSON.stringify({ manifest_version: 3, version }) });

/** A CRX3 file: the magic, version 3, a header of the given length, then the zip. */
function crx(body: Buffer): Buffer {
  const header = Buffer.from('signed-header-bytes');
  const prefix = Buffer.alloc(12);
  prefix.write('Cr24', 0, 'latin1');
  prefix.writeUInt32LE(3, 4);
  prefix.writeUInt32LE(header.length, 8);
  return Buffer.concat([prefix, header, body]);
}

interface Call {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: unknown;
}

type Answer = { status?: number; json: unknown };

/** A stand-in store: each URL answers from its queue in order; a URL with no answer left fails the test. */
function store(answers: Record<string, Answer[]>) {
  const calls: Call[] = [];
  const fetchFn = ((input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    calls.push({
      url,
      method: init?.method ?? 'GET',
      headers: Object.fromEntries(new Headers(init?.headers).entries()),
      body: init?.body,
    });
    const answer = answers[url]?.shift();
    if (answer === undefined) return Promise.reject(new Error(`unexpected store call: ${init?.method ?? 'GET'} ${url}`));
    return Promise.resolve(new Response(JSON.stringify(answer.json), { status: answer.status ?? 200 }));
  }) as typeof fetch;
  return { calls, fetchFn };
}

/** The output lines and the waits of one run, with BUILD read from the given bytes. */
function io(build: Buffer = extension('1.2.3')): Io & { lines: string[]; waits: number[] } {
  const lines: string[] = [];
  const waits: number[] = [];
  return {
    lines,
    waits,
    readFile: () => build,
    say: (line) => void lines.push(line),
    sleep: (ms) => {
      waits.push(ms);
      return Promise.resolve();
    },
  };
}

const quiet = { publishedItemRevisionStatus: { state: 'PUBLISHED', distributionChannels: [{ crxVersion: '1.2.2' }] } };
const uploaded = { itemId: ITEM, crxVersion: '1.2.3', uploadState: 'SUCCEEDED' };
const published = { itemId: ITEM, state: 'PENDING_REVIEW' };
const errorLines = (lines: string[]) => lines.filter((line) => line.startsWith('::error title=chrome-web-store::'));

describe('upload', () => {
  it("sends BUILD to the item's upload URL with the bearer token", async () => {
    const build = extension('1.2.3');
    const { calls, fetchFn } = store({
      [STATUS_URL]: [{ json: quiet }],
      [UPLOAD_URL]: [{ json: uploaded }],
      [PUBLISH_URL]: [{ json: published }],
    });
    expect(await run(['upload', '--item', ITEM, '--version', '1.2.3'], ENV, fetchFn, io(build))).toBe(0);
    const upload = calls.find((call) => call.url === UPLOAD_URL);
    expect(upload?.method).toBe('POST');
    expect(upload?.headers['authorization']).toBe(`Bearer ${TOKEN}`);
    expect(Buffer.from(upload?.body as Uint8Array).equals(build)).toBe(true);
    expect(upload?.headers['x-goog-upload-protocol']).toBeUndefined();
  });

  it('then publishes, with DEFAULT_PUBLISH and blockOnWarnings', async () => {
    const { calls, fetchFn } = store({
      [STATUS_URL]: [{ json: quiet }],
      [UPLOAD_URL]: [{ json: uploaded }],
      [PUBLISH_URL]: [{ json: published }],
    });
    expect(await run(['upload', '--item', ITEM, '--version', '1.2.3'], ENV, fetchFn, io())).toBe(0);
    expect(calls.map((call) => call.url)).toEqual([STATUS_URL, UPLOAD_URL, PUBLISH_URL]);
    const publish = calls[2];
    expect(publish?.method).toBe('POST');
    expect(publish?.headers['authorization']).toBe(`Bearer ${TOKEN}`);
    expect(JSON.parse(publish?.body as string)).toEqual({ publishType: 'DEFAULT_PUBLISH', blockOnWarnings: true });
  });

  it('refuses a zip whose manifest version differs from --version, naming both', async () => {
    const out = io(extension('1.2.2'));
    const { calls, fetchFn } = store({});
    expect(await run(['upload', '--item', ITEM, '--version', '1.2.3'], ENV, fetchFn, out)).toBe(1);
    expect(calls).toEqual([]);
    expect(errorLines(out.lines)).toEqual([
      '::error title=chrome-web-store::dist/extension.zip holds manifest version 1.2.2, but the release is 1.2.3',
    ]);
  });

  it('refuses while a revision is in review, naming its version', async () => {
    const out = io();
    const { calls, fetchFn } = store({
      [STATUS_URL]: [
        { json: { ...quiet, submittedItemRevisionStatus: { state: 'PENDING_REVIEW', distributionChannels: [{ crxVersion: '1.2.2' }] } } },
      ],
    });
    expect(await run(['upload', '--item', ITEM, '--version', '1.2.3'], ENV, fetchFn, out)).toBe(1);
    expect(calls.map((call) => call.url)).toEqual([STATUS_URL]);
    expect(errorLines(out.lines)).toEqual([
      '::error title=chrome-web-store::version 1.2.2 is still in review; wait for it, or cancel it in the dashboard',
    ]);
  });

  it('waits while the store processes the package, then publishes', async () => {
    const out = io();
    const { calls, fetchFn } = store({
      [STATUS_URL]: [
        { json: quiet },
        { json: { ...quiet, lastAsyncUploadState: 'IN_PROGRESS' } },
        { json: { ...quiet, lastAsyncUploadState: 'SUCCEEDED' } },
      ],
      [UPLOAD_URL]: [{ json: { itemId: ITEM, uploadState: 'IN_PROGRESS' } }],
      [PUBLISH_URL]: [{ json: published }],
    });
    expect(await run(['upload', '--item', ITEM, '--version', '1.2.3'], ENV, fetchFn, out)).toBe(0);
    expect(calls.map((call) => call.url)).toEqual([STATUS_URL, UPLOAD_URL, STATUS_URL, STATUS_URL, PUBLISH_URL]);
    expect(out.waits).toEqual([10_000, 10_000]);
    expect(out.lines).toContain('chrome-web-store: the store is still processing the package; checking again in 10 s');
  });

  it('gives up after its stated ceiling, naming the last state', async () => {
    const out = io();
    const busy = { json: { ...quiet, lastAsyncUploadState: 'IN_PROGRESS' } };
    const { calls, fetchFn } = store({
      [STATUS_URL]: [{ json: quiet }, ...Array.from({ length: 30 }, () => ({ ...busy }))],
      [UPLOAD_URL]: [{ json: { itemId: ITEM, uploadState: 'IN_PROGRESS' } }],
    });
    expect(await run(['upload', '--item', ITEM, '--version', '1.2.3'], ENV, fetchFn, out)).toBe(1);
    expect(out.waits).toHaveLength(30);
    expect(calls.some((call) => call.url === PUBLISH_URL)).toBe(false);
    expect(errorLines(out.lines)).toEqual([
      '::error title=chrome-web-store::the store was still processing the package after 300 s (last state IN_PROGRESS)',
    ]);
  });

  it('fails when the store rejects the package, naming its state', async () => {
    const out = io();
    const { calls, fetchFn } = store({
      [STATUS_URL]: [{ json: quiet }],
      [UPLOAD_URL]: [{ json: { itemId: ITEM, uploadState: 'FAILED' } }],
    });
    expect(await run(['upload', '--item', ITEM, '--version', '1.2.3'], ENV, fetchFn, out)).toBe(1);
    expect(calls.some((call) => call.url === PUBLISH_URL)).toBe(false);
    expect(errorLines(out.lines)).toEqual(['::error title=chrome-web-store::the store refused the package (upload state FAILED)']);
  });

  it("fails when the store refuses the upload, naming Google's error", async () => {
    const out = io();
    const { fetchFn } = store({
      [STATUS_URL]: [{ json: quiet }],
      [UPLOAD_URL]: [{ status: 400, json: { error: { code: 400, message: 'Manifest version must be higher.' } } }],
    });
    expect(await run(['upload', '--item', ITEM, '--version', '1.2.3'], ENV, fetchFn, out)).toBe(1);
    expect(errorLines(out.lines)).toEqual(['::error title=chrome-web-store::upload refused (HTTP 400): Manifest version must be higher.']);
  });

  it("fails when the store refuses the publish, naming Google's error", async () => {
    const out = io();
    const { fetchFn } = store({
      [STATUS_URL]: [{ json: quiet }],
      [UPLOAD_URL]: [{ json: uploaded }],
      [PUBLISH_URL]: [{ status: 400, json: { error: { code: 400, message: 'The item has warnings.' } } }],
    });
    expect(await run(['upload', '--item', ITEM, '--version', '1.2.3'], ENV, fetchFn, out)).toBe(1);
    expect(errorLines(out.lines)).toEqual(['::error title=chrome-web-store::publish refused (HTTP 400): The item has warnings.']);
  });

  it('of a .crx sends the raw upload headers and reads the manifest after the CRX3 header', async () => {
    const build = crx(extension('1.2.3'));
    const { calls, fetchFn } = store({
      [STATUS_URL]: [{ json: quiet }],
      [UPLOAD_URL]: [{ json: uploaded }],
      [PUBLISH_URL]: [{ json: published }],
    });
    const env = { ...ENV, BUILD: 'dist/extension.crx' };
    expect(await run(['upload', '--item', ITEM, '--version', '1.2.3'], env, fetchFn, io(build))).toBe(0);
    const upload = calls.find((call) => call.url === UPLOAD_URL);
    expect(upload?.headers['x-goog-upload-protocol']).toBe('raw');
    expect(upload?.headers['x-goog-upload-file-name']).toBe('extension.crx');
    expect(Buffer.from(upload?.body as Uint8Array).equals(build)).toBe(true);
  });

  it('refuses a package with no manifest.json, naming it', async () => {
    const out = io(zip({ 'background.js': 'x' }));
    const { calls, fetchFn } = store({});
    expect(await run(['upload', '--item', ITEM, '--version', '1.2.3'], ENV, fetchFn, out)).toBe(1);
    expect(calls).toEqual([]);
    expect(errorLines(out.lines)).toEqual(['::error title=chrome-web-store::dist/extension.zip has no manifest.json']);
  });

  it('refuses a file that is not a zip, naming it', async () => {
    const out = io(Buffer.from('not a zip'));
    const { calls, fetchFn } = store({});
    expect(await run(['upload', '--item', ITEM, '--version', '1.2.3'], ENV, fetchFn, out)).toBe(1);
    expect(calls).toEqual([]);
    expect(errorLines(out.lines)).toEqual(['::error title=chrome-web-store::dist/extension.zip is not a zip or CRX3 package']);
  });

  it('without --version fails naming the flag', async () => {
    const out = io();
    const { calls, fetchFn } = store({});
    expect(await run(['upload', '--item', ITEM], ENV, fetchFn, out)).toBe(1);
    expect(calls).toEqual([]);
    expect(errorLines(out.lines)).toEqual(['::error title=chrome-web-store::upload needs --version']);
  });

  it('with --dry-run checks the zip and manifest and makes no request', async () => {
    const out = io();
    const { calls, fetchFn } = store({});
    expect(await run(['upload', '--item', ITEM, '--version', '1.2.3', '--dry-run'], { BUILD: ENV.BUILD }, fetchFn, out)).toBe(0);
    expect(calls).toEqual([]);
    expect(out.lines).toEqual(['chrome-web-store: dry run: dist/extension.zip holds version 1.2.3; nothing sent']);
  });

  it('with --dry-run still refuses a version mismatch', async () => {
    const out = io(extension('1.2.2'));
    const { fetchFn } = store({});
    expect(await run(['upload', '--item', ITEM, '--version', '1.2.3', '--dry-run'], { BUILD: ENV.BUILD }, fetchFn, out)).toBe(1);
    expect(errorLines(out.lines)).toHaveLength(1);
  });
});

describe('the token', () => {
  it('a refused token fails at the first call, before any upload', async () => {
    const out = io();
    const { calls, fetchFn } = store({
      [STATUS_URL]: [{ status: 401, json: { error: { code: 401, message: 'Request had invalid authentication credentials.' } } }],
    });
    expect(await run(['upload', '--item', ITEM, '--version', '1.2.3'], ENV, fetchFn, out)).toBe(1);
    expect(calls.map((call) => call.url)).toEqual([STATUS_URL]);
    expect(errorLines(out.lines)).toEqual([
      '::error title=chrome-web-store::fetchStatus refused (HTTP 401): Request had invalid authentication credentials.',
    ]);
  });

  it('a refusal with no JSON body still names the HTTP status', async () => {
    const out = io();
    const fetchFn = (() => Promise.resolve(new Response('<html>bad gateway</html>', { status: 502 }))) as typeof fetch;
    expect(await run(['status', '--item', ITEM, '--version', '1.2.3'], ENV, fetchFn, out)).toBe(1);
    expect(errorLines(out.lines)).toEqual(['::error title=chrome-web-store::fetchStatus refused (HTTP 502): no error message']);
  });
});

describe('status', () => {
  const statusRun = async (json: unknown) => {
    const out = io();
    const { calls, fetchFn } = store({ [STATUS_URL]: [{ json }] });
    const code = await run(['status', '--item', ITEM, '--version', '1.2.3'], ENV, fetchFn, out);
    return { code, lines: out.lines, calls };
  };

  it('passes when the submitted revision has --version and is in review', async () => {
    const result = await statusRun({
      ...quiet,
      submittedItemRevisionStatus: { state: 'PENDING_REVIEW', distributionChannels: [{ crxVersion: '1.2.3' }] },
    });
    expect(result.code).toBe(0);
    expect(result.calls[0]?.headers['authorization']).toBe(`Bearer ${TOKEN}`);
    expect(result.lines).toEqual(['chrome-web-store: version 1.2.3 is PENDING_REVIEW']);
  });

  it('passes when the published revision has --version', async () => {
    const result = await statusRun({
      publishedItemRevisionStatus: { state: 'PUBLISHED', distributionChannels: [{ crxVersion: '1.2.3' }] },
    });
    expect(result.code).toBe(0);
    expect(result.lines).toEqual(['chrome-web-store: version 1.2.3 is PUBLISHED']);
  });

  it('fails on a rejected revision, naming its version and state and pointing to the dashboard', async () => {
    const result = await statusRun({
      ...quiet,
      submittedItemRevisionStatus: { state: 'REJECTED', distributionChannels: [{ crxVersion: '1.2.3' }] },
    });
    expect(result.code).toBe(1);
    expect(errorLines(result.lines)).toEqual([
      "::error title=chrome-web-store::version 1.2.3 is REJECTED; the store's reason is in the developer dashboard",
    ]);
  });

  it('fails on a cancelled revision, naming its state', async () => {
    const result = await statusRun({
      ...quiet,
      submittedItemRevisionStatus: { state: 'CANCELLED', distributionChannels: [{ crxVersion: '1.2.3' }] },
    });
    expect(result.code).toBe(1);
    expect(errorLines(result.lines)).toEqual([
      "::error title=chrome-web-store::version 1.2.3 is CANCELLED; the store's reason is in the developer dashboard",
    ]);
  });

  it('fails when no revision has --version, naming what the store holds', async () => {
    const result = await statusRun(quiet);
    expect(result.code).toBe(1);
    expect(errorLines(result.lines)).toEqual([
      '::error title=chrome-web-store::the store holds no revision of version 1.2.3 (published 1.2.2, submitted none)',
    ]);
  });

  it('fails on a taken-down item, pointing to the dashboard', async () => {
    const result = await statusRun({
      ...quiet,
      takenDown: true,
      publishedItemRevisionStatus: { state: 'PUBLISHED', distributionChannels: [{ crxVersion: '1.2.3' }] },
    });
    expect(result.code).toBe(1);
    expect(errorLines(result.lines)).toEqual([
      '::error title=chrome-web-store::the item is taken down; the reason is in the developer dashboard',
    ]);
  });

  it('without --version fails naming the flag', async () => {
    const out = io();
    const { calls, fetchFn } = store({});
    expect(await run(['status', '--item', ITEM], ENV, fetchFn, out)).toBe(1);
    expect(calls).toEqual([]);
    expect(errorLines(out.lines)).toEqual(['::error title=chrome-web-store::status needs --version']);
  });
});

describe('rollback', () => {
  const ROLLBACK = ['rollback', '--item', ITEM, '--new-version', '1.2.4', '--reason', 'smoke failed on 1.2.3'];

  it("calls the item's rollback method with the new version and reason", async () => {
    const out = io();
    const { calls, fetchFn } = store({
      [STATUS_URL]: [{ json: { publishedItemRevisionStatus: { state: 'PUBLISHED', distributionChannels: [{ crxVersion: '1.2.3' }] } } }],
      [ROLLBACK_URL]: [{ json: {} }],
    });
    expect(await run(ROLLBACK, ENV, fetchFn, out)).toBe(0);
    const rollback = calls.find((call) => call.url === ROLLBACK_URL);
    expect(rollback?.method).toBe('POST');
    expect(rollback?.headers['authorization']).toBe(`Bearer ${TOKEN}`);
    expect(JSON.parse(rollback?.body as string)).toEqual({ newVersion: '1.2.4', rollbackReason: 'smoke failed on 1.2.3' });
    expect(out.lines).toEqual(['chrome-web-store: rolled back from 1.2.3; the previous version is live as 1.2.4']);
  });

  it('with no published revision fails, naming it', async () => {
    const out = io();
    const { calls, fetchFn } = store({ [STATUS_URL]: [{ json: {} }] });
    expect(await run(ROLLBACK, ENV, fetchFn, out)).toBe(1);
    expect(calls.map((call) => call.url)).toEqual([STATUS_URL]);
    expect(errorLines(out.lines)).toEqual([
      '::error title=chrome-web-store::nothing is published, so there is nothing to roll back; the item is left as the store holds it',
    ]);
  });

  it("a refused rollback names Google's error", async () => {
    const out = io();
    const { fetchFn } = store({
      [STATUS_URL]: [{ json: quiet }],
      [ROLLBACK_URL]: [{ status: 400, json: { error: { code: 400, message: 'No previous version to roll back to.' } } }],
    });
    expect(await run(ROLLBACK, ENV, fetchFn, out)).toBe(1);
    expect(errorLines(out.lines)).toEqual([
      '::error title=chrome-web-store::rollback refused (HTTP 400): No previous version to roll back to.',
    ]);
  });

  it('without --new-version fails naming the flag', async () => {
    const out = io();
    const { calls, fetchFn } = store({});
    expect(await run(['rollback', '--item', ITEM, '--reason', 'x'], ENV, fetchFn, out)).toBe(1);
    expect(calls).toEqual([]);
    expect(errorLines(out.lines)).toEqual(['::error title=chrome-web-store::rollback needs --new-version']);
  });

  it('without --reason fails naming the flag', async () => {
    const out = io();
    const { calls, fetchFn } = store({});
    expect(await run(['rollback', '--item', ITEM, '--new-version', '1.2.4'], ENV, fetchFn, out)).toBe(1);
    expect(calls).toEqual([]);
    expect(errorLines(out.lines)).toEqual(['::error title=chrome-web-store::rollback needs --reason']);
  });

  it('with --dry-run makes no request', async () => {
    const out = io();
    const { calls, fetchFn } = store({});
    expect(await run([...ROLLBACK, '--dry-run'], {}, fetchFn, out)).toBe(0);
    expect(calls).toEqual([]);
    expect(out.lines).toEqual(['chrome-web-store: dry run: would roll back and republish as 1.2.4; nothing sent']);
  });
});

describe('arguments and credentials', () => {
  it.each(['CWS_PUBLISHER_ID', 'CWS_ACCESS_TOKEN', 'BUILD'])('a missing %s fails naming the variable', async (name) => {
    const out = io();
    const { calls, fetchFn } = store({});
    const env = Object.fromEntries(Object.entries(ENV).filter(([key]) => key !== name));
    expect(await run(['upload', '--item', ITEM, '--version', '1.2.3'], env, fetchFn, out)).toBe(1);
    expect(calls).toEqual([]);
    expect(errorLines(out.lines)).toEqual([`::error title=chrome-web-store::${name} is not set`]);
  });

  it('a missing --item fails naming the flag', async () => {
    const out = io();
    const { calls, fetchFn } = store({});
    expect(await run(['status', '--version', '1.2.3'], ENV, fetchFn, out)).toBe(1);
    expect(calls).toEqual([]);
    expect(errorLines(out.lines)).toEqual(['::error title=chrome-web-store::--item is required']);
  });

  it('an unknown command fails with the usage', async () => {
    const out = io();
    const { fetchFn } = store({});
    expect(await run(['publish', '--item', ITEM], ENV, fetchFn, out)).toBe(1);
    expect(errorLines(out.lines)).toEqual([`::error title=chrome-web-store::${USAGE}`]);
  });

  it('a flag with no value fails naming it', async () => {
    const out = io();
    const { fetchFn } = store({});
    expect(await run(['status', '--item'], ENV, fetchFn, out)).toBe(1);
    expect(errorLines(out.lines)).toEqual(['::error title=chrome-web-store::--item needs a value']);
  });
});
