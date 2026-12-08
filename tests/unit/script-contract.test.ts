import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

/**
 * The npm-script contract (shyden-labs/repo-template#314): every `npm run <script>` the template's workflows
 * call is named in docs/adopting.md's "The script contract" table, so a project copying the workflows knows
 * every script it must provide. Reading files is not a process or a connection, so this stays a unit test.
 */

/** Every script a workflow runs with `npm run <name>`. */
function scriptsCalled(texts: string[]): Set<string> {
  return new Set(texts.flatMap((text) => [...text.matchAll(/\bnpm run ([\w:-]+)/g)].map((m) => m[1] as string)));
}

/** The first column of the table under the "The script contract" heading, each name in backticks. */
function contractScripts(markdown: string): Set<string> {
  const section = markdown.split(/^## The script contract$/m)[1]?.split(/^## /m)[0] ?? '';
  return new Set([...section.matchAll(/^\| `([\w:-]+)` \|/gm)].map((m) => m[1] as string));
}

const WORKFLOWS = '.github/workflows';
const workflowTexts = () =>
  readdirSync(WORKFLOWS)
    .filter((name) => name.endsWith('.yml'))
    .map((name) => readFileSync(join(WORKFLOWS, name), 'utf8'));

describe('scriptsCalled', () => {
  it('finds each npm run, with its arguments and colon names', () => {
    expect(scriptsCalled(['run: npm run test:smoke -- --grep x', 'run: |\n  npm run lint\n  npm ci'])).toEqual(
      new Set(['test:smoke', 'lint']),
    );
  });

  it('finds none in text with no npm run', () => {
    expect(scriptsCalled(['run: npx wrangler deploy', 'run: npm ci'])).toEqual(new Set());
  });
});

describe('contractScripts', () => {
  const doc = [
    '# Adopting',
    '| `not-this` | x | y |',
    '## The script contract',
    '| Script | Called by | What it must do |',
    '| --- | --- | --- |',
    '| `build` | checks.yml | builds |',
    '| `test:smoke` | deploy-preview.yml | runs @smoke |',
    '## After',
    '| `nor-this` | x | y |',
  ].join('\n');

  it("reads only the contract section's first column", () => {
    expect(contractScripts(doc)).toEqual(new Set(['build', 'test:smoke']));
  });

  it('reads nothing when the section is missing', () => {
    expect(contractScripts('# Adopting\n| `build` | x | y |')).toEqual(new Set());
  });
});

describe('the script contract', () => {
  it('names every script the workflows call', () => {
    const contract = contractScripts(readFileSync('docs/adopting.md', 'utf8'));
    const missing = [...scriptsCalled(workflowTexts())].filter((name) => !contract.has(name)).sort();
    expect(missing, 'scripts a workflow calls that docs/adopting.md does not name').toEqual([]);
  });
});
