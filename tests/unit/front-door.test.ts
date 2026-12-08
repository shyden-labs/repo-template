import { afterEach, describe, it, expect, vi } from 'vitest';
import frontDoor, { target } from '../../workers/front-door/front-door.ts';

/**
 * The front door (shyden-labs/repo-template#312; the v0.2.0 design, goal 4): the production account's Worker
 * that forwards each non-prod address, server to server, to the non-prod account's workers.dev addresses.
 */

const ENV = { PRODUCT: 'shop', DOMAIN: 'example.com', NONPROD_SUBDOMAIN: 'shop-nonprod' };

describe('target', () => {
  it('sends dev.<domain> to the DEV Worker', () => {
    expect(target('dev.example.com', ENV)).toBe('shop-dev.shop-nonprod.workers.dev');
  });

  it("sends <n>-dev.<domain> to that pull request's Workers Preview", () => {
    expect(target('42-dev.example.com', ENV)).toBe('t42-shop-dev.shop-nonprod.workers.dev');
  });

  it('sends test.<domain> to the TEST Worker', () => {
    expect(target('test.example.com', ENV)).toBe('shop-test.shop-nonprod.workers.dev');
  });

  it.each([
    ['the bare domain', 'example.com'],
    ['a preview numbered 0', '0-dev.example.com'],
    ['a preview number with a leading 0', '042-dev.example.com'],
    ['a preview named in letters', 'abc-dev.example.com'],
    ['a deeper name', 'x.1-dev.example.com'],
    ['another domain', 'dev.example.org'],
    ['a domain that only ends like ours', 'dev.notexample.com'],
    ['www', 'www.example.com'],
  ])('knows nothing of %s', (_case, host) => {
    expect(target(host, ENV)).toBeNull();
  });
});

describe('fetch', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('forwards the method, path, query, headers and body to the target, and answers with its response', async () => {
    const seen: Request[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn((req: Request) => {
        seen.push(req);
        return Promise.resolve(new Response('from the preview', { status: 201 }));
      }),
    );
    const request = new Request('https://7-dev.example.com/api/items?page=2', {
      method: 'POST',
      headers: { 'Cf-Access-Jwt-Assertion': 'the-token', 'Content-Type': 'application/json' },
      body: '{"name":"x"}',
    });
    const response = await frontDoor.fetch(request, ENV);
    expect(response.status).toBe(201);
    expect(await response.text()).toBe('from the preview');
    const [forwarded] = seen;
    expect(forwarded?.url).toBe('https://t7-shop-dev.shop-nonprod.workers.dev/api/items?page=2');
    expect(forwarded?.method).toBe('POST');
    expect(forwarded?.headers.get('Cf-Access-Jwt-Assertion')).toBe('the-token');
    expect(await forwarded?.text()).toBe('{"name":"x"}');
  });

  it('answers 404 for an address it does not know, and forwards nothing', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const response = await frontDoor.fetch(new Request('https://www.example.com/'), ENV);
    expect(response.status).toBe(404);
    expect(await response.text()).toBe('Not found');
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
