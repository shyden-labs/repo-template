import { describe, it, expect, vi, beforeEach } from 'vitest';
import { execFileSync } from 'node:child_process';
import { USAGE, draftNotes, main, storyLine, ticketsIn } from '../../scripts/release-notes.ts';

/**
 * Drafting a release's notes from the Story lines of every ticket since the last release that went live
 * (shyden-labs/repo-template#317; the CI design's Releases, step 6). A session then rewrites the draft for
 * users and checks it before PROD.
 */
vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }));
vi.mock('../../scripts/tools.ts', () => ({ toolPath: (name: string) => `/fixed/${name}` }));
const run = vi.mocked(execFileSync);

describe('ticketsIn', () => {
  it("finds this repository's tickets, bare or named in full, once each, smallest first", () => {
    const log = [
      'feat: a (Refs #12) (#40)\n\nRefs shyden-labs/demo#12\nRefs shyden-labs/other#3',
      'fix: b (Refs Shyden-Labs/Demo#7) (#41)',
      'docs: c (#42)',
    ];
    expect(ticketsIn(log, 'shyden-labs/demo')).toEqual([7, 12]);
  });

  it('finds none in commits with no reference', () => {
    expect(ticketsIn(['chore: x (#1)'], 'shyden-labs/demo')).toEqual([]);
  });

  it('does not take a pull request number in a squash title for a ticket', () => {
    expect(ticketsIn(['feat: a (#40)'], 'shyden-labs/demo')).toEqual([]);
  });
});

describe('storyLine', () => {
  it('reads the Story section as one line', () => {
    const body = '## Story\nAs a player, I want saves to sync,\nso that I can switch phones.\n\n## Context\nx';
    expect(storyLine(body)).toBe('As a player, I want saves to sync, so that I can switch phones.');
  });

  it('reads a Story section that ends the body', () => {
    expect(storyLine('## Story\nAs a player, I want x.')).toBe('As a player, I want x.');
  });

  it('gives null for a body with no Story section, or an empty one', () => {
    expect(storyLine('## Context\nx')).toBeNull();
    expect(storyLine('## Story\n\n## Context\nx')).toBeNull();
  });
});

describe('draftNotes', () => {
  it('lists each story with its ticket, then the tickets with none', () => {
    expect(
      draftNotes('shyden-labs/demo', 'v0.3.0', [
        { number: 7, title: 'Sync saves', story: 'As a player, I want saves to sync.' },
        { number: 9, title: 'Fix a crash', story: null },
      ]),
    ).toBe(
      [
        '## v0.3.0',
        '',
        '- As a player, I want saves to sync. (shyden-labs/demo#7)',
        '',
        'Tickets with no Story line, to write by hand:',
        '',
        '- shyden-labs/demo#9: Fix a crash',
        '',
      ].join('\n'),
    );
  });

  it('adds no hand-written list when every ticket has a Story line', () => {
    expect(draftNotes('shyden-labs/demo', 'v0.3.0', [{ number: 7, title: 'Sync saves', story: 'As a player, I want x.' }])).toBe(
      '## v0.3.0\n\n- As a player, I want x. (shyden-labs/demo#7)\n',
    );
  });

  it('says so when no ticket landed', () => {
    expect(draftNotes('shyden-labs/demo', 'v0.3.0', [])).toBe('## v0.3.0\n\nNo ticket landed since the last live release.\n');
  });
});

describe('main', () => {
  let out: string[];
  beforeEach(() => {
    out = [];
    run.mockReset();
  });
  const say = (text: string): void => void out.push(text);
  const calls = () => run.mock.calls.map(([tool, args]) => [tool, args]);

  it.each([
    ['no arguments', []],
    ['a repository without its owner', ['demo', 'v0.3.0']],
    ['a tag that is not a version', ['shyden-labs/demo', 'main']],
    ['an extra argument', ['shyden-labs/demo', 'v0.3.0', 'x']],
  ])('refuses %s, naming the usage, and runs nothing', (_case, args) => {
    expect(() => main(args, say)).toThrow(USAGE);
    expect(run).not.toHaveBeenCalled();
  });

  it('reads the commits since the last live release, then each ticket, and prints the draft', () => {
    run.mockReturnValueOnce('v0.3.0-rc.1\n');
    run.mockReturnValueOnce(JSON.stringify([{ tagName: 'v0.2.0' }]));
    run.mockReturnValueOnce('feat: a (Refs #7) (#40)\n\nRefs shyden-labs/demo#7\0fix: b (Refs #9) (#41)\0');
    run.mockReturnValueOnce(JSON.stringify({ title: 'Sync saves', body: '## Story\nAs a player, I want saves to sync.' }));
    run.mockReturnValueOnce(JSON.stringify({ title: 'Fix a crash', body: 'no story' }));
    expect(main(['shyden-labs/demo', 'v0.3.0-rc.1'], say)).toBe(0);
    expect(calls()).toEqual([
      ['/fixed/git', ['tag', '--list', 'v0.3.0-rc.1']],
      [
        '/fixed/gh',
        ['release', 'list', '-R', 'shyden-labs/demo', '--exclude-drafts', '--exclude-pre-releases', '--limit', '1', '--json', 'tagName'],
      ],
      ['/fixed/git', ['log', '--format=%B%x00', 'v0.2.0..v0.3.0-rc.1']],
      ['/fixed/gh', ['issue', 'view', '7', '-R', 'shyden-labs/demo', '--json', 'title,body']],
      ['/fixed/gh', ['issue', 'view', '9', '-R', 'shyden-labs/demo', '--json', 'title,body']],
    ]);
    expect(out.join('')).toContain('- As a player, I want saves to sync. (shyden-labs/demo#7)');
    expect(out.join('')).toContain('- shyden-labs/demo#9: Fix a crash');
  });

  it('writes to stdout when no writer is given', () => {
    const write = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    run.mockReturnValueOnce('v0.1.0\n');
    run.mockReturnValueOnce('[]');
    run.mockReturnValueOnce('');
    expect(main(['shyden-labs/demo', 'v0.1.0'])).toBe(0);
    expect(write).toHaveBeenCalledWith('## v0.1.0\n\nNo ticket landed since the last live release.\n');
    write.mockRestore();
  });

  it('reads every commit up to the tag when nothing has gone live yet', () => {
    run.mockReturnValueOnce('v0.1.0\n');
    run.mockReturnValueOnce('[]');
    run.mockReturnValueOnce('');
    expect(main(['shyden-labs/demo', 'v0.1.0'], say)).toBe(0);
    expect(calls()[2]).toEqual(['/fixed/git', ['log', '--format=%B%x00', 'v0.1.0']]);
    expect(out.join('')).toContain('No ticket landed since the last live release.');
  });

  it('names a tag that does not exist and how to proceed, and drafts nothing', () => {
    const write = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    run.mockReturnValueOnce('');
    expect(main(['shyden-labs/demo', 'v0.4.0'], say)).toBe(1);
    expect(write.mock.calls).toEqual([
      [
        'No tag v0.4.0 in this checkout. If it is on GitHub, run `git fetch --tags`; to draft before the release, tag HEAD locally first with `git tag v0.4.0`.\n',
      ],
    ]);
    expect(calls()).toEqual([['/fixed/git', ['tag', '--list', 'v0.4.0']]]);
    expect(out).toEqual([]);
    write.mockRestore();
  });
});
