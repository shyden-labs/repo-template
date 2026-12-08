import { describe, it, expect, beforeAll, vi } from 'vitest';
import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair, type JWTVerifyGetKey } from 'jose';

/**
 * The DEV Worker's Access check (shyden-labs/repo-template#312; the v0.2.0 design, goal 5): a request is let
 * through only with a valid `Cf-Access-Jwt-Assertion`, checked the way Cloudflare documents (team key set,
 * issuer, audience) and its stricter reference (RS256 only, `exp` and `sub` required). Keys are made here,
 * so no test reaches the network.
 */

// The default key set is Cloudflare's remote one; here it is stood in, so its address and caching are seen.
const remote = vi.hoisted(() => ({ calls: [] as string[], keys: undefined as JWTVerifyGetKey | undefined }));
vi.mock('jose', async (importOriginal) => {
  const real = await importOriginal<typeof import('jose')>();
  return {
    ...real,
    createRemoteJWKSet: (url: URL) => {
      remote.calls.push(url.href);
      return remote.keys;
    },
  };
});

const { verifyAccess } = await import('../../workers/access-check/access-check.ts');

const TEAM = 'https://shyden.cloudflareaccess.com';
const AUD = 'aud-of-the-dev-application';
let keys: JWTVerifyGetKey;
let signingKey: CryptoKey;
let otherKey: CryptoKey;

beforeAll(async () => {
  const [mine, other] = await Promise.all([generateKeyPair('RS256'), generateKeyPair('RS256')]);
  signingKey = mine.privateKey;
  otherKey = other.privateKey;
  const jwk = { ...(await exportJWK(mine.publicKey)), kid: 'k1', alg: 'RS256' };
  keys = createLocalJWKSet({ keys: [jwk] });
  remote.keys = keys;
});

/** A token as Access issues it, with any claim overridden. */
async function token(
  claims: { aud?: string; iss?: string; sub?: string | null; exp?: number } = {},
  key: CryptoKey = signingKey,
): Promise<string> {
  const jwt = new SignJWT({}).setProtectedHeader({ alg: 'RS256', kid: 'k1' }).setIssuedAt();
  jwt.setAudience(claims.aud ?? AUD).setIssuer(claims.iss ?? TEAM);
  if (claims.sub !== null) jwt.setSubject(claims.sub ?? 'user-1');
  jwt.setExpirationTime(claims.exp ?? Math.floor(Date.now() / 1000) + 600);
  return jwt.sign(key);
}

const request = (path: string, jwt?: string) =>
  new Request(`https://5-dev.example.com${path}`, jwt === undefined ? {} : { headers: { 'Cf-Access-Jwt-Assertion': jwt } });
const check = (req: Request, bypassPaths?: string[]) =>
  verifyAccess(req, { teamDomain: TEAM, aud: AUD, keys, ...(bypassPaths === undefined ? {} : { bypassPaths }) });

async function expectRefused(result: Promise<Response | null>): Promise<void> {
  const response = await result;
  expect(response?.status).toBe(403);
  expect(await response?.text()).toBe('Forbidden');
}

describe('verifyAccess', () => {
  it('lets a request with a valid token through', async () => {
    expect(await check(request('/', await token()))).toBeNull();
  });

  it('refuses a request with no token', async () => {
    await expectRefused(check(request('/')));
  });

  it("refuses a token for another application's audience", async () => {
    await expectRefused(check(request('/', await token({ aud: 'another-application' }))));
  });

  it('refuses a token from another issuer', async () => {
    await expectRefused(check(request('/', await token({ iss: 'https://evil.cloudflareaccess.com' }))));
  });

  it('refuses an expired token', async () => {
    await expectRefused(check(request('/', await token({ exp: Math.floor(Date.now() / 1000) - 600 }))));
  });

  it('refuses a token with no subject', async () => {
    await expectRefused(check(request('/', await token({ sub: null }))));
  });

  it('refuses an HS256 token, whatever secret signed it', async () => {
    const hs = await new SignJWT({ sub: 'user-1' })
      .setProtectedHeader({ alg: 'HS256', kid: 'k1' })
      .setAudience(AUD)
      .setIssuer(TEAM)
      .setExpirationTime('10m')
      .sign(new TextEncoder().encode('a-shared-secret-of-thirty-two-bytes!'));
    await expectRefused(check(request('/', hs)));
  });

  it("refuses a PS256 token even when the key set's key does not name its algorithm", async () => {
    const pss = await generateKeyPair('PS256');
    const bare = createLocalJWKSet({ keys: [{ ...(await exportJWK(pss.publicKey)), kid: 'k2' }] });
    const ps = await new SignJWT({ sub: 'user-1' })
      .setProtectedHeader({ alg: 'PS256', kid: 'k2' })
      .setAudience(AUD)
      .setIssuer(TEAM)
      .setExpirationTime('10m')
      .sign(pss.privateKey);
    await expectRefused(verifyAccess(request('/', ps), { teamDomain: TEAM, aud: AUD, keys: bare }));
  });

  it('refuses a token signed by a key not in the team key set', async () => {
    await expectRefused(check(request('/', await token({}, otherKey))));
  });

  it('refuses a header that is not a token at all', async () => {
    await expectRefused(check(request('/', 'not-a-jwt')));
  });

  it('lets a bypassed path through without a token: a prefix entry ending in /, or an exact one', async () => {
    expect(await check(request('/widget/app.js'), ['/widget/', '/embed'])).toBeNull();
    expect(await check(request('/embed'), ['/widget/', '/embed'])).toBeNull();
  });

  it('refuses a path that only looks like a bypassed one', async () => {
    await expectRefused(check(request('/widgetx'), ['/widget/', '/embed']));
    await expectRefused(check(request('/embed/x'), ['/widget/', '/embed']));
    await expectRefused(check(request('/embedded'), ['/widget/', '/embed']));
  });

  it("uses the team's own certs address by default, built once per team", async () => {
    const jwt = await token();
    const req = () => request('/', jwt);
    expect(await verifyAccess(req(), { teamDomain: TEAM, aud: AUD })).toBeNull();
    expect(await verifyAccess(req(), { teamDomain: TEAM, aud: AUD })).toBeNull();
    expect(remote.calls).toEqual([`${TEAM}/cdn-cgi/access/certs`]);
  });
});
