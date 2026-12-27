import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * What each workflow file is called elsewhere (shyden-labs/repo-template#427): an extension project's failures were
 * titled with the web workflows' names, and the guide's loop left the extension's two entry files out.
 */
const FOLDER = '.github/workflows';
const files = readdirSync(FOLDER).filter((file) => file.endsWith('.yml'));
const read = (file: string): string => readFileSync(`${FOLDER}/${file}`, 'utf8');

describe.each(files)('%s', (file) => {
  it("titles no error with another workflow's name", () => {
    const titles = [...read(file).matchAll(/title=([\w-]+)/g)].map(([, title]) => `${title ?? ''}.yml`);
    expect(titles.filter((title) => title !== file && files.includes(title))).toEqual([]);
  });
});

describe("the guide's loop that makes a project's entry files", () => {
  const guide = readFileSync('docs/adopting.md', 'utf8');
  const looped = /^for f in (.+); do$/m.exec(guide)?.[1]?.split(' ') ?? [];
  // An entry file starts runs by itself. A library writes its own, since the template's is also called (the guide says so).
  // release-template.yml is the template's own release, which no project copies.
  const entries = files.filter((file) => !/^ {2}workflow_call:/m.test(read(file)) && file !== 'release-template.yml');

  it.each(entries)('makes %s', (file) => {
    expect(looped).toContain(file);
  });

  it('is followed by where working-directory goes for a package in a subfolder', () => {
    expect(guide).toContain('add `working-directory: <folder>` to the `with:` of every call that takes it');
  });
});
