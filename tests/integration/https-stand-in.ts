import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import type { RequestListener } from 'node:http';
import { createServer, type Server } from 'node:https';
import { join } from 'node:path';

/**
 * A local HTTPS server standing in for a download site. Every curl that follows redirects follows only HTTPS ones
 * (shyden-labs/repo-template#480), so the stand-ins serve HTTPS too: a certificate for 127.0.0.1 made for the run, which
 * curl trusts through `CURL_CA_BUNDLE` (curl's documented environment variable for its CA bundle).
 */
export interface HttpsStandIn {
  server: Server;
  /** The certificate file: give it to curl as CURL_CA_BUNDLE. */
  certificate: string;
}

/** Makes a certificate for 127.0.0.1 in `dir` and serves `listener` over HTTPS on a free port. */
export async function httpsStandIn(dir: string, listener: RequestListener): Promise<HttpsStandIn> {
  const key = join(dir, 'stand-in.key');
  const certificate = join(dir, 'stand-in.crt');
  execFileSync(
    'openssl',
    [
      'req',
      '-x509',
      '-newkey',
      'ec',
      '-pkeyopt',
      'ec_paramgen_curve:prime256v1',
      '-nodes',
      '-keyout',
      key,
      '-out',
      certificate,
      '-days',
      '1',
      '-subj',
      '/CN=127.0.0.1',
      '-addext',
      'subjectAltName=IP:127.0.0.1',
    ],
    { stdio: 'ignore' },
  );
  const server = createServer({ key: readFileSync(key), cert: readFileSync(certificate) }, listener);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { server, certificate };
}
