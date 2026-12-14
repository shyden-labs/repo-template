/**
 * The stand-in extension's build (shyden-labs/repo-template#318, Task B3): copies src/ into dist/ and zips it
 * as extension.zip, the file build-release.yml attests and the store client uploads.
 *
 * Two builds of one commit give the same bytes (reproducible-builds.org): the entries are named in sorted
 * order, every file gets the same timestamp and mode, and zip runs with -X (no owner or extra timestamps)
 * and -D (no folder entries) under TZ=UTC, since a zip stores local times.
 */
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';

/** 1980-01-01T00:00:00Z, the earliest time a zip can store. */
const FIXED_TIME = 315_532_800;

rmSync('dist', { recursive: true, force: true });
rmSync('extension.zip', { force: true });
mkdirSync('dist');
const names = readdirSync('src').sort();
for (const name of names) {
  const path = `dist/${name}`;
  writeFileSync(path, readFileSync(`src/${name}`));
  chmodSync(path, 0o644);
  utimesSync(path, FIXED_TIME, FIXED_TIME);
}
execFileSync('zip', ['-X', '-D', '-q', '../extension.zip', ...names], {
  cwd: 'dist',
  stdio: 'inherit',
  env: { ...process.env, TZ: 'UTC' },
});
