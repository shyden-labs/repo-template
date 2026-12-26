import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { parse } from 'yaml';

/**
 * A failed download in CI is tried again within its own step (Shyden, 2026-12-13,
 * shyden-labs/repo-template#351): up to 3 tries, 15 s apart, a `::warning::` naming each failure, an
 * `::error::` at the limit. Every other retry stays banned. The installs go through
 * `scripts/npm-ci.ts`, whose own tests cover its tries; this suite covers every other `run:` script.
 */

interface Step {
  name?: string;
  run?: string;
}

const WORKFLOWS = '.github/workflows';
const ACTIONS = '.github/actions';

/** A command that downloads over the network. A curl whose output goes to /dev/null is a ping, not a download. */
const DOWNLOADS = [
  /\bdocker\s+pull\b/,
  /\bwget\b/,
  /\bgh\s+release\s+download\b/,
  /\bgh\s+run\s+download\b/,
  /\bgh\s+api\s+\S*actions\/artifacts\//,
  /\bgh\s+api\s+\S*releases\b/,
  /\bcurl\b(?![^\n]*--output\s+\/dev\/null)(?![^\n]*-o\s+\/dev\/null)/,
];

/** The retry form, hands-on's (shyden-labs/hands-on#172). */
const FORM = [/\bfor attempt in 1 2 3; do\b/, /\bsleep 15\b/, /::warning::[^\n]*\$attempt of 3\b/, /::error\b[^\n:]*::[^\n]*in 3 tries\b/];

/** The script without its shell comments, so a comment naming a command neither counts nor satisfies. */
function code(script: string): string {
  return script
    .split('\n')
    .filter((line) => !line.trim().startsWith('#'))
    .join('\n');
}

/** Each `<file>: <step>` whose run: script downloads without the retry form. */
function unretried(file: string, steps: Step[]): string[] {
  return steps.flatMap((step, i) => {
    if (step.run === undefined) return [];
    const script = code(step.run);
    if (!DOWNLOADS.some((d) => d.test(script))) return [];
    return FORM.every((f) => f.test(script)) ? [] : [`${file}: ${step.name ?? `step ${i + 1}`}`];
  });
}

function stepsOf(text: string): Step[] {
  const doc = parse(text) as { jobs?: Record<string, { steps?: Step[] }>; runs?: { steps?: Step[] } };
  return [...Object.values(doc.jobs ?? {}).flatMap((job) => job.steps ?? []), ...(doc.runs?.steps ?? [])];
}

const files = [
  ...readdirSync(WORKFLOWS)
    .filter((f) => /\.ya?ml$/.test(f))
    .map((f) => `${WORKFLOWS}/${f}`),
  ...readdirSync(ACTIONS).map((d) => `${ACTIONS}/${d}/action.yml`),
];

const RETRIED = `for attempt in 1 2 3; do
  curl --fail --output "$RUNNER_TEMP/a" https://example.test/a && exit 0
  echo "::warning::Download $attempt of 3 of a failed"
  [ "$attempt" = 3 ] || sleep 15
done
echo "::error::a could not be downloaded in 3 tries"
exit 1
`;

describe('every download in CI is tried again within its step', () => {
  // One test per file, so each stays under the 1 s limit and a failure names its file
  // (shyden-labs/repo-template#459).
  it.each(files)('finds no download without the retry form in %s', (file) => {
    expect(unretried(file, stepsOf(readFileSync(file, 'utf8')))).toEqual([]);
  });

  it.each([
    ['a curl to a file', 'curl --fail --output "$RUNNER_TEMP/a" https://example.test/a\n'],
    ['a docker pull', 'docker pull "$IMAGE"\n'],
    ['a wget', 'wget https://example.test/a\n'],
    ['a release download', 'gh release download v1 --repo a/b\n'],
    ["a release's details", 'release="$(gh api repos/a/b/releases/latest)"\n'],
  ])('refuses %s with no retry', (_, run) => {
    expect(unretried('ci.yml', [{ name: 'Get it', run }])).toEqual(['ci.yml: Get it']);
  });

  it('names an unnamed step by its number', () => {
    expect(unretried('ci.yml', [{ run: 'echo hi' }, { run: 'wget https://example.test/a' }])).toEqual(['ci.yml: step 2']);
  });

  it('passes a download in the retry form', () => {
    expect(unretried('ci.yml', [{ name: 'Get it', run: RETRIED }])).toEqual([]);
  });

  it.each([
    ['3 tries', RETRIED.replace('1 2 3', '1 2')],
    ['the pause', RETRIED.replace('sleep 15', 'sleep 1')],
    ['a warning per failure', RETRIED.replace('::warning::', 'warning: ')],
    ['an error at the limit', RETRIED.replace('::error::', 'error: ')],
  ])('refuses a retry without %s', (_, run) => {
    expect(unretried('ci.yml', [{ name: 'Get it', run }])).toEqual(['ci.yml: Get it']);
  });

  it('passes a ping, a step that downloads nothing and a step with no run:', () => {
    expect(
      unretried('ci.yml', [
        { name: 'Ping', run: 'curl --fail --max-time 10 --output /dev/null "$url"\n' },
        { name: 'Build', run: 'npm run build\n' },
        { name: 'Checkout' },
      ]),
    ).toEqual([]);
  });

  it('does not take a shell comment naming a download for one', () => {
    expect(unretried('ci.yml', [{ name: 'Build', run: '# was: curl -o a https://example.test/a\nnpm run build\n' }])).toEqual([]);
  });
});
