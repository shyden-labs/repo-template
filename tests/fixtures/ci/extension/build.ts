/**
 * The stand-in extension's build (shyden-labs/repo-template#318, Task B3): copies src/ into dist/ and zips it
 * as extension.zip, the file build-release.yml attests and the store client uploads.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';

rmSync('dist', { recursive: true, force: true });
rmSync('extension.zip', { force: true });
mkdirSync('dist');
for (const name of readdirSync('src')) writeFileSync(`dist/${name}`, readFileSync(`src/${name}`));
execFileSync('zip', ['-r', '../extension.zip', '.'], { cwd: 'dist', stdio: 'inherit' });
