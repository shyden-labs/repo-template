/**
 * The front door (shyden-labs/repo-template#312; the v0.2.0 design, goal 4). The production account owns the
 * domain, and Cloudflare hands a subdomain to another account only on Enterprise, so this Worker, in the
 * production account, forwards each non-prod address server to server to the non-prod account's workers.dev
 * addresses:
 *
 *   dev.<DOMAIN>       -> <PRODUCT>-dev.<NONPROD_SUBDOMAIN>.workers.dev       (DEV main)
 *   <n>-dev.<DOMAIN>   -> t<n>-<PRODUCT>-dev.<NONPROD_SUBDOMAIN>.workers.dev  (pull request n's Workers Preview)
 *   test.<DOMAIN>      -> <PRODUCT>-test.<NONPROD_SUBDOMAIN>.workers.dev      (TEST)
 *   anything else      -> 404
 *
 * Cloudflare Access sits on `*dev.<DOMAIN>` in the production account, so a DEV request arrives here already
 * signed in, and its Cf-Access-Jwt-Assertion header is forwarded with it for the DEV Worker to check. The door
 * works everything out from the address, so opening or closing a preview changes nothing in this account.
 * It is deployed only through the `prod` environment, with Shyden's approval.
 */

export interface FrontDoorEnv {
  PRODUCT: string;
  DOMAIN: string;
  /** The non-prod account's workers.dev subdomain. */
  NONPROD_SUBDOMAIN: string;
}

/** The workers.dev host a non-prod address forwards to, or null for an address the door does not know. */
export function target(host: string, env: FrontDoorEnv): string | null {
  const suffix = `.${env.DOMAIN}`;
  if (!host.endsWith(suffix)) return null;
  const name = host.slice(0, -suffix.length);
  const workers = `${env.NONPROD_SUBDOMAIN}.workers.dev`;
  if (name === 'dev') return `${env.PRODUCT}-dev.${workers}`;
  if (name === 'test') return `${env.PRODUCT}-test.${workers}`;
  const preview = /^([1-9]\d*)-dev$/.exec(name)?.[1];
  return preview === undefined ? null : `t${preview}-${env.PRODUCT}-dev.${workers}`;
}

export default {
  async fetch(request: Request, env: FrontDoorEnv): Promise<Response> {
    const url = new URL(request.url);
    const host = target(url.hostname, env);
    if (host === null) return new Response('Not found', { status: 404 });
    url.hostname = host;
    // A new Request from the old one keeps its method, headers (the Access token included) and body.
    return fetch(new Request(url, request));
  },
};
