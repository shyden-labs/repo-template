import { describe, it, expect, vi, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { deflateRawSync } from 'node:zlib';
import { main, processIo, run, USAGE, type Io } from '../../scripts/chrome-web-store.ts';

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

/**
 * A zip holding the given files, each deflated as Chrome's packer writes them, or stored uncompressed, with an
 * optional archive comment after the end record.
 */
function zip(files: Record<string, string>, options: { stored?: boolean; comment?: string } = {}): Buffer {
  const method = options.stored === true ? 0 : 8;
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const data = method === 8 ? deflateRawSync(Buffer.from(text)) : Buffer.from(text);
    const size = Buffer.byteLength(text);
    const nameBytes = Buffer.from(name);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(size, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(method, 10);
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
  const comment = Buffer.from(options.comment ?? '');
  end.writeUInt16LE(comment.length, 20);
  return Buffer.concat([...locals, directory, end, comment]);
}

const extension = (version: string): Buffer =>
  zip({ 'background.js': 'chrome.runtime.id;', 'manifest.json': JSON.stringify({ manifest_version: 3, version }) });

/** A CRX file: the magic, its format version (3 today), a header of the given length, then the zip. */
function crx(body: Buffer, format = 3): Buffer {
  const header = Buffer.from('signed-header-bytes');
  const prefix = Buffer.alloc(12);
  prefix.write('Cr24', 0, 'latin1');
  prefix.writeUInt32LE(format, 4);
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

  it('with --dry-run makes no request and needs no credentials', async () => {
    const out = io();
    const { calls, fetchFn } = store({});
    expect(await run(['status', '--item', ITEM, '--version', '1.2.3', '--dry-run'], {}, fetchFn, out)).toBe(0);
    expect(calls).toEqual([]);
    expect(out.lines).toEqual(['chrome-web-store: dry run: would check that version 1.2.3 is in review or published; nothing sent']);
  });

  it('with --dry-run still needs --version', async () => {
    const out = io();
    const { calls, fetchFn } = store({});
    expect(await run(['status', '--item', ITEM, '--dry-run'], {}, fetchFn, out)).toBe(1);
    expect(calls).toEqual([]);
    expect(errorLines(out.lines)).toEqual(['::error title=chrome-web-store::status needs --version']);
  });
});

describe('rollback', () => {
  const ROLLBACK = ['rollback', '--item', ITEM, '--to', '1.2.2', '--reason', 'smoke failed on 1.2.3'];
  const live = (crxVersion: string) => ({
    json: { publishedItemRevisionStatus: { state: 'PUBLISHED', distributionChannels: [{ crxVersion }] } },
  });

  it("calls the item's rollback method with the target, the next version above the live one, and the reason", async () => {
    const out = io();
    const { calls, fetchFn } = store({ [STATUS_URL]: [live('1.2.3')], [ROLLBACK_URL]: [{ json: {} }] });
    expect(await run(ROLLBACK, ENV, fetchFn, out)).toBe(0);
    const rollback = calls.find((call) => call.url === ROLLBACK_URL);
    expect(rollback?.method).toBe('POST');
    expect(rollback?.headers['authorization']).toBe(`Bearer ${TOKEN}`);
    expect(JSON.parse(rollback?.body as string)).toEqual({
      targetCrxVersion: '1.2.2',
      newVersion: '1.2.3.1',
      rollbackReason: 'smoke failed on 1.2.3',
    });
    expect(out.lines).toEqual(['chrome-web-store: rolled back from 1.2.3 to 1.2.2, now live as 1.2.3.1']);
  });

  // Google's reference: newVersion must be higher than the live version ("if the current published version is
  // 1.1, the new version could be 1.1.1"); a manifest version has one to four integers, each at most 65535.
  it.each([
    ['1', '1.1'],
    ['1.1', '1.1.1'],
    ['1.2.3', '1.2.3.1'],
    ['1.2.3.1', '1.2.3.2'],
    ['1.2.3.65534', '1.2.3.65535'],
  ])('with %s live, republishes as %s', async (published, next) => {
    const out = io();
    const { calls, fetchFn } = store({ [STATUS_URL]: [live(published)], [ROLLBACK_URL]: [{ json: {} }] });
    expect(await run(ROLLBACK, ENV, fetchFn, out)).toBe(0);
    const rollback = calls.find((call) => call.url === ROLLBACK_URL);
    expect((JSON.parse(rollback?.body as string) as { newVersion: string }).newVersion).toBe(next);
  });

  it('with the fourth integer at its limit, fails naming it and sends no rollback', async () => {
    const out = io();
    const { calls, fetchFn } = store({ [STATUS_URL]: [live('1.2.3.65535')] });
    expect(await run(ROLLBACK, ENV, fetchFn, out)).toBe(1);
    expect(calls.map((call) => call.url)).toEqual([STATUS_URL]);
    expect(errorLines(out.lines)).toEqual([
      '::error title=chrome-web-store::no version above 1.2.3.65535 is left to republish as; roll back by hand in the developer dashboard',
    ]);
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

  it('without --to fails naming the flag', async () => {
    const out = io();
    const { calls, fetchFn } = store({});
    expect(await run(['rollback', '--item', ITEM, '--reason', 'x'], ENV, fetchFn, out)).toBe(1);
    expect(calls).toEqual([]);
    expect(errorLines(out.lines)).toEqual(['::error title=chrome-web-store::rollback needs --to']);
  });

  it('without --reason fails naming the flag', async () => {
    const out = io();
    const { calls, fetchFn } = store({});
    expect(await run(['rollback', '--item', ITEM, '--to', '1.2.2'], ENV, fetchFn, out)).toBe(1);
    expect(calls).toEqual([]);
    expect(errorLines(out.lines)).toEqual(['::error title=chrome-web-store::rollback needs --reason']);
  });

  it('with --dry-run makes no request', async () => {
    const out = io();
    const { calls, fetchFn } = store({});
    expect(await run([...ROLLBACK, '--dry-run'], {}, fetchFn, out)).toBe(0);
    expect(calls).toEqual([]);
    expect(out.lines).toEqual(['chrome-web-store: dry run: would roll back to 1.2.2, republished above the live version; nothing sent']);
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

describe('the package', () => {
  const upload = ['upload', '--item', ITEM, '--version', '1.2.3', '--dry-run'];
  const dry = async (build: Buffer, path = ENV.BUILD) => {
    const out = io(build);
    const { fetchFn } = store({});
    return { code: await run(upload, { BUILD: path }, fetchFn, out), errors: errorLines(out.lines) };
  };

  it('reads a zip with an archive comment after its end record', async () => {
    expect(await dry(zip({ 'manifest.json': '{"version":"1.2.3"}' }, { comment: 'built by CI' }))).toEqual({ code: 0, errors: [] });
  });

  it('reads a manifest stored without compression', async () => {
    expect(await dry(zip({ 'manifest.json': '{"version":"1.2.3"}' }, { stored: true }))).toEqual({ code: 0, errors: [] });
  });

  it('refuses a manifest with no version, naming it', async () => {
    expect(await dry(zip({ 'manifest.json': '{"manifest_version":3}' }))).toEqual({
      code: 1,
      errors: ["::error title=chrome-web-store::dist/extension.zip's manifest.json has no version"],
    });
  });

  it('refuses a CRX of another format version, naming it', async () => {
    expect(await dry(crx(extension('1.2.3'), 2), 'dist/extension.crx')).toEqual({
      code: 1,
      errors: ['::error title=chrome-web-store::dist/extension.crx is not a zip or CRX3 package'],
    });
  });

  it('refuses a CRX cut short inside its header, naming it', async () => {
    expect(await dry(Buffer.from('Cr24\u0003'), 'dist/extension.crx')).toEqual({
      code: 1,
      errors: ['::error title=chrome-web-store::dist/extension.crx is not a zip or CRX3 package'],
    });
  });
});

describe('what the store leaves out', () => {
  it('an in-review revision with no version is named as unknown', async () => {
    const out = io();
    const { fetchFn } = store({ [STATUS_URL]: [{ json: { submittedItemRevisionStatus: { state: 'PENDING_REVIEW' } } }] });
    expect(await run(['upload', '--item', ITEM, '--version', '1.2.3'], ENV, fetchFn, out)).toBe(1);
    expect(errorLines(out.lines)).toEqual([
      '::error title=chrome-web-store::version unknown is still in review; wait for it, or cancel it in the dashboard',
    ]);
  });

  it('an upload answer with no state is refused, saying so', async () => {
    const out = io();
    const { calls, fetchFn } = store({ [STATUS_URL]: [{ json: quiet }], [UPLOAD_URL]: [{ json: { itemId: ITEM } }] });
    expect(await run(['upload', '--item', ITEM, '--version', '1.2.3'], ENV, fetchFn, out)).toBe(1);
    expect(calls.some((call) => call.url === PUBLISH_URL)).toBe(false);
    expect(errorLines(out.lines)).toEqual(['::error title=chrome-web-store::the store refused the package (upload state not given)']);
  });

  it('a publish answer with no state still reports the submission', async () => {
    const out = io();
    const { fetchFn } = store({ [STATUS_URL]: [{ json: quiet }], [UPLOAD_URL]: [{ json: uploaded }], [PUBLISH_URL]: [{ json: {} }] });
    expect(await run(['upload', '--item', ITEM, '--version', '1.2.3'], ENV, fetchFn, out)).toBe(0);
    expect(out.lines).toEqual(['chrome-web-store: version 1.2.3 submitted (state not given)']);
  });

  it('a status answer with an empty body means nothing is published', async () => {
    const out = io();
    const fetchFn = (() => Promise.resolve(new Response('', { status: 200 }))) as typeof fetch;
    expect(await run(['rollback', '--item', ITEM, '--to', '1.2.2', '--reason', 'x'], ENV, fetchFn, out)).toBe(1);
    expect(errorLines(out.lines)).toEqual([
      '::error title=chrome-web-store::nothing is published, so there is nothing to roll back; the item is left as the store holds it',
    ]);
  });

  it('status with nothing published names none', async () => {
    const out = io();
    const { fetchFn } = store({
      [STATUS_URL]: [
        { json: { submittedItemRevisionStatus: { state: 'PENDING_REVIEW', distributionChannels: [{ crxVersion: '1.2.2' }] } } },
      ],
    });
    expect(await run(['status', '--item', ITEM, '--version', '1.2.3'], ENV, fetchFn, out)).toBe(1);
    expect(errorLines(out.lines)).toEqual([
      '::error title=chrome-web-store::the store holds no revision of version 1.2.3 (published none, submitted 1.2.2)',
    ]);
  });

  it('status fails on a revision with no state, saying the store named none', async () => {
    const out = io();
    const { fetchFn } = store({
      [STATUS_URL]: [{ json: { submittedItemRevisionStatus: { distributionChannels: [{ crxVersion: '1.2.3' }] } } }],
    });
    expect(await run(['status', '--item', ITEM, '--version', '1.2.3'], ENV, fetchFn, out)).toBe(1);
    expect(errorLines(out.lines)).toEqual([
      "::error title=chrome-web-store::version 1.2.3 is in no state the store named; the store's reason is in the developer dashboard",
    ]);
  });

  it('status fails on a state it does not know, naming it', async () => {
    const out = io();
    const { fetchFn } = store({
      [STATUS_URL]: [
        { json: { submittedItemRevisionStatus: { state: 'ITEM_STATE_UNSPECIFIED', distributionChannels: [{ crxVersion: '1.2.3' }] } } },
      ],
    });
    expect(await run(['status', '--item', ITEM, '--version', '1.2.3'], ENV, fetchFn, out)).toBe(1);
    expect(errorLines(out.lines)).toEqual([
      "::error title=chrome-web-store::version 1.2.3 is ITEM_STATE_UNSPECIFIED; the store's reason is in the developer dashboard",
    ]);
  });

  it.each(['STAGED', 'PUBLISHED_TO_TESTERS'])('status passes on %s', async (state) => {
    const out = io();
    const { fetchFn } = store({
      [STATUS_URL]: [{ json: { submittedItemRevisionStatus: { state, distributionChannels: [{ crxVersion: '1.2.3' }] } } }],
    });
    expect(await run(['status', '--item', ITEM, '--version', '1.2.3'], ENV, fetchFn, out)).toBe(0);
    expect(out.lines).toEqual([`chrome-web-store: version 1.2.3 is ${state}`]);
  });
});

describe('failures that are not refusals', () => {
  // The entry workflows run `npm run test:smoke -- test`, and npm appends the name to the script's command
  // (shyden-labs/repo-template#416).
  it.each(['test', 'prod'])('the environment name npm appends, %s, changes nothing', async (name) => {
    const out = io();
    const { fetchFn } = store({});
    expect(await run(['status', '--item', ITEM, '--version', '1.2.3', name, '--dry-run'], ENV, fetchFn, out)).toBe(0);
    expect(errorLines(out.lines)).toEqual([]);
  });

  it.each([[['staging']], [['test', 'prod']]])('any other extra argument fails with the usage: %j', async (extra) => {
    const out = io();
    const { fetchFn } = store({});
    expect(await run(['status', '--item', ITEM, '--version', '1.2.3', '--dry-run', ...extra], ENV, fetchFn, out)).toBe(1);
    expect(errorLines(out.lines)).toEqual([`::error title=chrome-web-store::${USAGE}`]);
  });

  it('an unknown flag fails with the usage', async () => {
    const out = io();
    const { fetchFn } = store({});
    expect(await run(['status', '--item', ITEM, '--force'], ENV, fetchFn, out)).toBe(1);
    expect(errorLines(out.lines)).toEqual([`::error title=chrome-web-store::${USAGE}`]);
  });

  it('a network failure is not swallowed: the run rejects with it', async () => {
    const failure = new TypeError('fetch failed');
    const fetchFn = (() => Promise.reject(failure)) as typeof fetch;
    await expect(run(['status', '--item', ITEM, '--version', '1.2.3'], ENV, fetchFn, io())).rejects.toBe(failure);
  });
});

describe('the command line', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it("main reads the process's environment and writes to stdout", async () => {
    vi.stubEnv('CWS_PUBLISHER_ID', PUBLISHER);
    vi.stubEnv('CWS_ACCESS_TOKEN', '');
    const write = vi.spyOn(process.stdout, 'write').mockReturnValue(true);
    expect(await main(['status', '--item', ITEM, '--version', '1.2.3'])).toBe(1);
    expect(write).toHaveBeenCalledWith('::error title=chrome-web-store::CWS_ACCESS_TOKEN is not set\n');
  });

  it('the process reads files from the disk', () => {
    expect(processIo.readFile('package.json').equals(readFileSync('package.json'))).toBe(true);
  });

  it('the process waits the time it is given', async () => {
    vi.useFakeTimers();
    let done = false;
    const waiting = processIo.sleep(10_000).then(() => {
      done = true;
    });
    await vi.advanceTimersByTimeAsync(9_999);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await waiting;
    expect(done).toBe(true);
  });
});
