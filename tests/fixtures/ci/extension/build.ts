/**
 * The stand-in extension's build (shyden-labs/repo-template#318, Task B3). It copies src/ into dist/ and
 * zips it as extension.zip, the file that build-release.yml attests and the store client uploads.
 *
 * The zip is reproducible (reproducible-builds.org): one commit always gives the same bytes, however late it
 * is built. Each file in dist/ gets a fixed time and mode, the entries are listed in sorted order, and zip
 * runs with -X (no owner ids or extra time fields) and -D (no folder entries). TZ is set to UTC because a
 * zip stores local time.
 */
import { execFileSync } from 'node:child_process';
import { chmodSync, copyFileSync, mkdirSync, readdirSync, rmSync, utimesSync } from 'node:fs';
import { join } from 'node:path';

/** The earliest time a zip can store: 1980-01-01T00:00:00Z, in seconds since the epoch. */
const ZIP_EPOCH = 315_532_800;

rmSync('dist', { recursive: true, force: true });
rmSync('extension.zip', { force: true });
mkdirSync('dist');

const entries = readdirSync('src').sort((a, b) => a.localeCompare(b, 'en'));
for (const entry of entries) {
  const target = join('dist', entry);
  copyFileSync(join('src', entry), target);
  chmodSync(target, 0o644);
  utimesSync(target, ZIP_EPOCH, ZIP_EPOCH);
}

execFileSync('zip', ['-X', '-D', '-q', join('..', 'extension.zip'), ...entries], {
  cwd: 'dist',
  env: { ...process.env, TZ: 'UTC' },
  stdio: 'inherit',
});
