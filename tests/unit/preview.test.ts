import { readFileSync } from 'node:fs';
import { afterEach, describe, it, expect, vi } from 'vitest';
import {
  checkProblem,
  databaseName,
  duplicateProblem,
  main,
  previewName,
  previewNumber,
  slotProblem,
  sweepTargets,
  type OpenPr,
} from '../../scripts/preview.ts';

/**
 * The rules behind every pull request's DEV preview (shyden-labs/repo-template#312; the v0.2.0 design, goal 2):
 * which number a pull request's preview takes, its names, the slot cap, the one-preview-per-ticket rule, and
 * what the daily sweep removes. A preview's database is bound by the project's own cloudflare.config.ts, which cf
 * builds with isPreview set (shyden-labs/repo-template#359), so nothing here writes a config.
 */

const pr = (number: number, title: string, author = 'ShydenMcM'): OpenPr => ({ number, title, author });

describe('previewNumber', () => {
  it("takes the ticket from the title's closing reference", () => {
    expect(previewNumber(pr(9, 'feat: x (Refs #5)'))).toBe(5);
  });

  it('takes the ticket from a full owner/repo reference', () => {
    expect(previewNumber(pr(9, 'feat: x (Refs shyden-labs/site#5)'))).toBe(5);
  });

  it('gives a Dependabot pull request its own number, even when its title names a reference', () => {
    expect(previewNumber(pr(31, 'chore(deps): bump x', 'dependabot[bot]'))).toBe(31);
    expect(previewNumber(pr(31, 'chore(deps): bump x (Refs #5)', 'dependabot[bot]'))).toBe(31);
  });

  it('gives a title with no ticket no preview', () => {
    expect(previewNumber(pr(9, 'feat: x'))).toBeNull();
  });
});

describe('names', () => {
  it('names the preview t<n> and its database <product>-dev-t<n>', () => {
    expect(previewName(5)).toBe('t5');
    expect(databaseName('shop', 5)).toBe('shop-dev-t5');
  });
});

describe('slotProblem', () => {
  const open = [pr(9, 'feat: x (Refs #1)'), pr(10, 'feat: y (Refs #2)')];

  it("counts only this product's preview databases, never DEV main's, TEST's or another product's", () => {
    const databases = ['shop-dev', 'shop-test', 'other-dev-t1', 'shop-dev-t1', 'shop-dev-tx', 'shop-dev-t2-old'];
    expect(slotProblem(databases, 'shop', 2, 3, open)).toBeNull();
  });

  it('refuses a new preview at the cap, naming the pull request holding each slot', () => {
    expect(slotProblem(['shop-dev-t1', 'shop-dev-t2'], 'shop', 2, 3, open)).toBe(
      'No preview slot: 2 of 2 in use, held by t1 (pull request #9), t2 (pull request #10). Run again once one closes.',
    );
  });

  it('names a slot no open pull request holds as one the sweep frees', () => {
    expect(slotProblem(['shop-dev-t4'], 'shop', 1, 3, [])).toBe(
      'No preview slot: 1 of 1 in use, held by t4 (no open pull request; the daily sweep removes it). Run again once one closes.',
    );
  });

  it("does not count this preview's own database, so a second push to it never hits the cap", () => {
    expect(slotProblem(['shop-dev-t1', 'shop-dev-t3'], 'shop', 2, 3, open)).toBeNull();
  });
});

describe('duplicateProblem', () => {
  it('refuses a second open pull request for the same ticket, naming the first', () => {
    const open = [pr(12, 'fix: b (Refs #7)'), pr(3, 'feat: a (Refs #7)'), pr(9, 'feat: c (Refs #7)')];
    expect(duplicateProblem(open, 7, 9)).toBe(
      'Ticket 7 already has a preview from pull request #3. One open pull request per ticket gets a preview.',
    );
  });

  it('lets the only pull request for a ticket through', () => {
    expect(duplicateProblem([pr(9, 'feat: c (Refs #7)'), pr(10, 'feat: d (Refs #8)')], 7, 9)).toBeNull();
  });
});

describe('checkProblem', () => {
  it('reports the duplicate before the slot cap', () => {
    const open = [pr(3, 'feat: a (Refs #7)'), pr(9, 'feat: c (Refs #7)')];
    expect(checkProblem({ databases: ['shop-dev-t1'], product: 'shop', cap: 1, n: 7, prNumber: 9, openPrs: open })).toMatch(
      /^Ticket 7 already has a preview/,
    );
  });

  it('reports the slot cap when there is no duplicate, and nothing when both pass', () => {
    const open = [pr(9, 'feat: c (Refs #7)')];
    expect(checkProblem({ databases: ['shop-dev-t1'], product: 'shop', cap: 1, n: 7, prNumber: 9, openPrs: open })).toMatch(
      /^No preview slot/,
    );
    expect(checkProblem({ databases: [], product: 'shop', cap: 1, n: 7, prNumber: 9, openPrs: open })).toBeNull();
  });
});

describe('sweepTargets', () => {
  it("returns the previews no open pull request names, in order, ignoring DEV main's and other products'", () => {
    const databases = ['shop-dev', 'shop-dev-t5', 'shop-dev-t12', 'other-dev-t3', 'shop-dev-t2'];
    expect(sweepTargets(databases, 'shop', [pr(9, 'x (Refs #2)')])).toEqual([5, 12]);
  });

  it("keeps a Dependabot pull request's preview, which is named by its own number", () => {
    expect(sweepTargets(['shop-dev-t31'], 'shop', [pr(31, 'chore(deps): bump x', 'dependabot[bot]')])).toEqual([]);
  });

  it("removes a retitled pull request's old preview, since its title now names another ticket", () => {
    expect(sweepTargets(['shop-dev-t5', 'shop-dev-t6'], 'shop', [pr(9, 'x (Refs #6)')])).toEqual([5]);
  });
});

describe('main', () => {
  const out: string[] = [];
  const errors: string[] = [];
  const io = { out: (line: string) => void out.push(line), error: (line: string) => void errors.push(line) };
  afterEach(() => {
    out.length = 0;
    errors.length = 0;
  });
  const OPEN = JSON.stringify([{ number: 9, title: 'feat: c (Refs #7)', author: { login: 'ShydenMcM' } }]);
  const DATABASES = JSON.stringify([
    { name: 'shop-dev', uuid: 'a' },
    { name: 'shop-dev-t4', uuid: 'b' },
  ]);

  it('number: prints the preview number', () => {
    expect(main(['number'], { TITLE: 'feat: c (Refs #7)', AUTHOR: 'ShydenMcM', PR_NUMBER: '9' }, io)).toBe(0);
    expect(out).toEqual(['7']);
  });

  it('number: reads a missing AUTHOR as nobody, so the ticket comes from the title', () => {
    expect(main(['number'], { TITLE: 'chore(deps): bump x (Refs #7)', PR_NUMBER: '31' }, io)).toBe(0);
    expect(out).toEqual(['7']);
  });

  it('number: fails naming the fix when the title has no ticket', () => {
    expect(main(['number'], { TITLE: 'feat: c', AUTHOR: 'ShydenMcM', PR_NUMBER: '9' }, io)).toBe(1);
    expect(errors[0]).toMatch(/^::error title=preview::.*\(Refs #N\)/);
  });

  it('check: passes, or fails with the problem as a GitHub error', () => {
    const env = { PRODUCT: 'shop', N: '7', PR_NUMBER: '9', CAP: '8', OPEN_PRS: OPEN, DATABASES };
    expect(main(['check'], env, io)).toBe(0);
    expect(main(['check'], { ...env, CAP: '1' }, io)).toBe(1);
    expect(errors).toEqual([
      '::error title=preview::No preview slot: 1 of 1 in use, held by t4 (no open pull request; the daily sweep removes it). Run again once one closes.',
    ]);
  });

  // gh names a GitHub App's login with an app/ prefix in its JSON (measured 2026-12-19 on this repository's own
  // Dependabot pull request), where the event payload says dependabot[bot].
  it("sweep: keeps Dependabot's preview, whose author gh pr list names app/dependabot", () => {
    const open = JSON.stringify([{ number: 4, title: 'chore(deps): bump x', author: { is_bot: true, login: 'app/dependabot' } }]);
    expect(main(['sweep'], { PRODUCT: 'shop', OPEN_PRS: open, DATABASES }, io)).toBe(0);
    expect(out).toEqual([]);
  });

  // A fork's pull request gets no preview, and its title is anyone's to write (shyden-labs/repo-template#312).
  it('check and sweep: a pull request from a fork holds no ticket and keeps no preview', () => {
    const fork = JSON.stringify([{ number: 11, title: 'feat: d (Refs #4)', author: { login: 'someone' }, isCrossRepository: true }]);
    expect(main(['check'], { PRODUCT: 'shop', N: '4', PR_NUMBER: '9', CAP: '8', OPEN_PRS: fork, DATABASES }, io)).toBe(0);
    expect(main(['sweep'], { PRODUCT: 'shop', OPEN_PRS: fork, DATABASES }, io)).toBe(0);
    expect(out).toEqual(['4']);
  });

  it.each([
    ['deploy-preview.yml', 1],
    ['sweep-previews.yml', 2],
  ])('%s asks GitHub which pull requests come from a fork', (file, times) => {
    const workflow = readFileSync(`.github/workflows/${file}`, 'utf8');
    expect(workflow.match(/gh pr list .*/g)).toEqual(
      Array.from({ length: times }, () => 'gh pr list --state open --limit 1000 --json number,title,author,isCrossRepository)"'),
    );
  });

  it('sweep: prints one preview number per line', () => {
    expect(main(['sweep'], { PRODUCT: 'shop', OPEN_PRS: '[]', DATABASES }, io)).toBe(0);
    expect(out).toEqual(['4']);
  });

  it.each([
    ['an unknown subcommand', ['deploy'], {}],
    ['no subcommand', [], {}],
    ['a missing variable', ['number'], { TITLE: 'x' }],
    ['a number that is not one', ['check'], { PRODUCT: 'shop', N: 'x', PR_NUMBER: '9', CAP: '8', OPEN_PRS: '[]', DATABASES: '[]' }],
  ])('refuses %s, naming the usage or the variable', (_case, args, env) => {
    expect(main(args, env, io)).toBe(1);
    expect(errors[0]).toMatch(/^::error title=preview::/);
  });

  // cf binds a preview's database through the project's cloudflare.config.ts, so no config is written here.
  it('config: is no command, so it fails naming the usage and reads no file', () => {
    expect(main(['config', 'tests/unit/preview.test.ts', 'db-7'], { PRODUCT: 'shop', N: '7' }, io)).toBe(1);
    expect(errors).toEqual([`::error title=preview::usage: node scripts/preview.ts number | check | sweep`]);
  });

  describe('with its defaults', () => {
    afterEach(() => {
      vi.unstubAllEnvs();
      vi.restoreAllMocks();
    });

    it("reads the process's environment, prints to stdout, and reports a problem on stderr", () => {
      vi.stubEnv('TITLE', 'feat: c (Refs #7)');
      vi.stubEnv('AUTHOR', 'ShydenMcM');
      vi.stubEnv('PR_NUMBER', '9');
      const stdout: string[] = [];
      const stderr: string[] = [];
      vi.spyOn(process.stdout, 'write').mockImplementation((text) => (stdout.push(String(text)), true));
      vi.spyOn(process.stderr, 'write').mockImplementation((text) => (stderr.push(String(text)), true));
      expect(main(['number'])).toBe(0);
      expect(main(['deploy'])).toBe(1);
      expect(stdout).toEqual(['7\n']);
      expect(stderr).toHaveLength(1);
      expect(stderr[0]).toMatch(/^::error title=preview::usage: .*\n$/);
    });
  });
});
