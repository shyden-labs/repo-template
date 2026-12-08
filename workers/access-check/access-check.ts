/**
 * The DEV Worker's Cloudflare Access check (shyden-labs/repo-template#312; the v0.2.0 design, goal 5). A
 * project copies this file into its DEV Worker and calls it first on every request: DEV main and every pull
 * request's Workers Preview answer on `workers.dev`, which only the front door should reach, so a request
 * without Access's token for this application is refused.
 *
 * The check is Cloudflare's documented one ("Validate JWTs": the team's key set at
 * `<team domain>/cdn-cgi/access/certs`, the issuer and the application's audience), with its stricter
 * identity-gated-edge reference's extras: RS256 alone, and `exp` and `sub` required. Both the team domain and
 * the audience are the production account's Access application's, since the front door forwards its token.
 *
 * `bypassPaths` lists the paths Access itself lets through without a sign-in (ShyDesk's embed): an entry
 * ending in `/` lets through that path and everything under it, any other entry that exact path alone.
 *
 *   const refused = await verifyAccess(request, { teamDomain: env.TEAM_DOMAIN, aud: env.POLICY_AUD });
 *   if (refused !== null) return refused;
 */
import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose';

export interface AccessOptions {
  /** The team's address, such as `https://<team>.cloudflareaccess.com`; also the token's issuer. */
  teamDomain: string;
  /** The Access application's audience (AUD) tag. */
  aud: string;
  bypassPaths?: readonly string[];
  /** The key set; by default Cloudflare's for the team, fetched and cached by jose. */
  keys?: JWTVerifyGetKey;
}

/** One remote key set per team, so its keys are fetched once and cached across requests. */
const remoteKeys = new Map<string, JWTVerifyGetKey>();

function teamKeys(teamDomain: string): JWTVerifyGetKey {
  let keys = remoteKeys.get(teamDomain);
  if (keys === undefined) {
    keys = createRemoteJWKSet(new URL('/cdn-cgi/access/certs', teamDomain));
    remoteKeys.set(teamDomain, keys);
  }
  return keys;
}

function bypassed(path: string, bypassPaths: readonly string[]): boolean {
  return bypassPaths.some((entry) => (entry.endsWith('/') ? path.startsWith(entry) : path === entry));
}

/** The same answer for every refusal, so it tells a caller nothing about why. */
const forbidden = (): Response => new Response('Forbidden', { status: 403 });

/** `null` when the request may go on; otherwise the 403 to answer with. */
export async function verifyAccess(request: Request, options: AccessOptions): Promise<Response | null> {
  if (bypassed(new URL(request.url).pathname, options.bypassPaths ?? [])) return null;
  const token = request.headers.get('Cf-Access-Jwt-Assertion');
  if (token === null) return forbidden();
  try {
    await jwtVerify(token, options.keys ?? teamKeys(options.teamDomain), {
      issuer: options.teamDomain,
      audience: options.aud,
      algorithms: ['RS256'],
      requiredClaims: ['exp', 'sub'],
    });
    return null;
  } catch {
    return forbidden();
  }
}
