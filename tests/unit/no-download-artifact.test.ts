import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { parse } from 'yaml';

/**
 * actions/download-artifact@v8.0.2, its newest release, prints Node's DEP0005 Buffer() warning in every job that uses
 * it (measured in shyden-labs/hands-on run 50139634555; upstream actions/download-artifact#484), and a warning is a
 * build failure (shyden-labs/repo-template#373). The runner's GitHub CLI downloads instead: `gh run download` by name,
 * or GitHub's artifact API by ID where several artifacts share a name. Copied from shyden-labs/hands-on#258. Reading
 * a file is not a process or a connection, so this stays a unit test.
 */
interface Job {
  uses?: string;
  permissions?: Record<string, string>;
  steps?: { run?: string }[];
}

const WORKFLOWS = '.github/workflows';
const files = readdirSync(WORKFLOWS).filter((f) => /\.ya?ml$/.test(f));
const jobsOf = (file: string): Record<string, Job> =>
  (parse(readFileSync(`${WORKFLOWS}/${file}`, 'utf8')) as { jobs?: Record<string, Job> }).jobs ?? {};
const DOWNLOAD = /\bgh\s+run\s+download\b|\bgh\s+api\s+\S*actions\/artifacts\//;
const downloads = (job: Job): boolean => (job.steps ?? []).some((s) => DOWNLOAD.test(s.run ?? ''));
const downloadingFiles = files.filter((file) => Object.values(jobsOf(file)).some(downloads));

describe('no workflow downloads artifacts with actions/download-artifact', () => {
  it.each(files)('%s does not use it', (file) => {
    expect(readFileSync(`${WORKFLOWS}/${file}`, 'utf8')).not.toMatch(/^\s*-?\s*uses:\s*actions\/download-artifact@/m);
  });
});

describe('the GitHub CLI may read the run artifacts wherever it downloads', () => {
  it('finds the downloading workflows', () => {
    expect(downloadingFiles).toEqual(expect.arrayContaining(['build-release.yml', 'sonarcloud.yml', 'deploy-test.yml']));
  });

  it.each(downloadingFiles)('each job in %s that downloads holds actions: read', (file) => {
    for (const [name, job] of Object.entries(jobsOf(file)).filter(([, j]) => downloads(j))) {
      expect(job.permissions?.['actions'], `${file} job ${name}`).toBe('read');
    }
  });

  // A called workflow's job gets no more than its caller's job allows.
  it.each(files)('each job in %s calling a downloading workflow grants actions: read', (file) => {
    for (const [name, job] of Object.entries(jobsOf(file))) {
      const called = downloadingFiles.find((d) => job.uses === `$/.github/workflows/${d}`);
      // read, or write where a job of the called workflow also deletes the run's own caches (self-test's browser
      // cache, shyden-labs/repo-template#379): write includes read.
      if (called !== undefined) expect(['read', 'write'], `${file} job ${name} calling ${called}`).toContain(job.permissions?.['actions']);
    }
  });
});
