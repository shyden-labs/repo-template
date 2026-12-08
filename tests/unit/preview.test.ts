import { afterEach, describe, it, expect, vi } from 'vitest';
import { readFileSync, writeFileSync } from 'node:fs';
import {
  checkProblem,
  databaseName,
  duplicateProblem,
  main,
  parseJsonc,
  previewConfig,
  previewName,
  previewNumber,
  slotProblem,
  sweepTargets,
  type OpenPr,
} from '../../scripts/preview.ts';

/**
 * The rules behind every pull request's DEV preview (shyden-labs/repo-template#312; the v0.2.0 design, goal 2):
 * which number a pull request's preview takes, its names, its generated Wrangler config, the slot cap, the
 * one-preview-per-ticket rule, and what the daily sweep removes.
 */

vi.mock('node:fs', () => ({ readFileSync: vi.fn(), writeFileSync: vi.fn() }));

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

describe('previewConfig', () => {
  const base = {
    name: 'shop-dev',
    main: 'src/index.ts',
    preview_urls: false,
    d1_databases: [{ binding: 'DB', database_name: 'shop-dev', database_id: 'main-db' }],
    previews: { vars: { TEAM_DOMAIN: 'https://t.cloudflareaccess.com' } },
  };

  it("binds the preview's own database, keeps the base's other settings, and turns preview URLs on", () => {
    expect(previewConfig(base, 'shop', 5, 'db-5')).toEqual({
      ...base,
      name: 'shop-dev',
      preview_urls: true,
      previews: {
        vars: { TEAM_DOMAIN: 'https://t.cloudflareaccess.com' },
        d1_databases: [{ binding: 'DB', database_name: 'shop-dev-t5', database_id: 'db-5' }],
      },
    });
  });

  it('uses the binding name it is given, and works when the base has no previews block', () => {
    const { previews: _none, ...bare } = base;
    expect(previewConfig(bare, 'shop', 5, 'db-5', 'DATA')).toMatchObject({
      previews: { d1_databases: [{ binding: 'DATA', database_name: 'shop-dev-t5', database_id: 'db-5' }] },
    });
  });

  it('does not change the base it was given', () => {
    const copy = structuredClone(base);
    previewConfig(base, 'shop', 5, 'db-5');
    expect(base).toEqual(copy);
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

describe('parseJsonc', () => {
  it('reads JSON with line and block comments and trailing commas, leaving comment-like text in strings', () => {
    const text = `{
      // a line comment
      "name": "shop-dev", /* a block
      comment */ "url": "https://x.example/a//b",
      "note": "/* not a comment */",
      "quote": "a \\" // still a string",
      "list": [1, 2,],
    }`;
    expect(parseJsonc(text)).toEqual({
      name: 'shop-dev',
      url: 'https://x.example/a//b',
      note: '/* not a comment */',
      quote: 'a " // still a string',
      list: [1, 2],
    });
  });

  it('refuses a file that is not an object', () => {
    expect(() => parseJsonc('[1]')).toThrow('the Wrangler config is not a JSON object');
  });
});

describe('main', () => {
  const out: string[] = [];
  const errors: string[] = [];
  const io = { out: (line: string) => void out.push(line), error: (line: string) => void errors.push(line) };
  afterEach(() => {
    out.length = 0;
    errors.length = 0;
    vi.mocked(writeFileSync).mockReset();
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

  it('config: writes wrangler.preview.json beside the base config', () => {
    vi.mocked(readFileSync).mockReturnValueOnce('{ "name": "shop-dev", // comment\n "main": "src/index.ts", }');
    expect(main(['config', 'wrangler.jsonc', 'db-7'], { PRODUCT: 'shop', N: '7' }, io)).toBe(0);
    expect(readFileSync).toHaveBeenCalledWith('wrangler.jsonc', 'utf8');
    const [path, text] = vi.mocked(writeFileSync).mock.calls[0] ?? [];
    expect(path).toBe('wrangler.preview.json');
    expect(typeof text).toBe('string');
    expect(JSON.parse(text as string)).toEqual({
      name: 'shop-dev',
      main: 'src/index.ts',
      preview_urls: true,
      previews: { d1_databases: [{ binding: 'DB', database_name: 'shop-dev-t7', database_id: 'db-7' }] },
    });
  });

  it('config: writes the generated file into the same folder as a base config elsewhere', () => {
    vi.mocked(readFileSync).mockReturnValueOnce('{}');
    expect(main(['config', 'apps/web/wrangler.jsonc', 'db-7', 'DATA'], { PRODUCT: 'shop', N: '7' }, io)).toBe(0);
    expect(vi.mocked(writeFileSync).mock.calls[0]?.[0]).toBe('apps/web/wrangler.preview.json');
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
    ['config without its arguments', ['config'], { PRODUCT: 'shop', N: '7' }],
  ])('refuses %s, naming the usage or the variable', (_case, args, env) => {
    expect(main(args, env, io)).toBe(1);
    expect(errors[0]).toMatch(/^::error title=preview::/);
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
