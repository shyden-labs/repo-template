import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { USAGE, aptFetched, defaultIo, main, type Io } from '../../scripts/apt-fetched.ts';

vi.mock('node:fs', () => ({ readFileSync: vi.fn(() => 'text'), existsSync: vi.fn(), realpathSync: vi.fn() }));

/**
 * browsers.yml keeps apt's downloads for `playwright install --with-deps` in actions/cache
 * (shyden-labs/repo-template#505), and says whether apt downloaded anything, so the self-test proves a hit downloads
 * nothing. apt prints one "Need to get <size> of archives." line per install: `0 B` (or `0 B/<total>`) when every
 * package was already in its archive folder.
 */

describe('aptFetched', () => {
  it('a cold install downloads', () => {
    expect(aptFetched('Reading package lists...\nNeed to get 45.3 MB of archives.\nGet:1 http://x noble/main a 1 [2 kB]\n')).toBe(true);
  });

  it('a warm install downloads nothing', () => {
    expect(aptFetched('Need to get 0 B/45.3 MB of archives.\nAfter this operation, 150 MB of additional disk space will be used.\n')).toBe(
      false,
    );
  });

  it('reads every install in the log: one with a download is a download', () => {
    expect(aptFetched('Need to get 0 B/45.3 MB of archives.\nNeed to get 1,024 kB of archives.\n')).toBe(true);
  });

  it('several installs that each downloaded nothing downloaded nothing', () => {
    expect(aptFetched('Need to get 0 B/45.3 MB of archives.\r\nNeed to get 0 B of archives.\r\n')).toBe(false);
  });

  it('a log with no apt install (macOS, or nothing to install) downloaded nothing', () => {
    expect(aptFetched('Downloading Chromium 140.0 from https://cdn.playwright.dev\n')).toBe(false);
  });

  it('a size that is not zero, such as 0.5 kB, is a download', () => {
    expect(aptFetched('Need to get 0.5 kB of archives.\n')).toBe(true);
  });
});

function io(text: string): Io & { errors: string[]; logs: string[] } {
  const errors: string[] = [];
  const logs: string[] = [];
  return { read: () => text, error: (t) => errors.push(t), log: (t) => logs.push(t), errors, logs };
}

describe('main', () => {
  it('prints the GITHUB_OUTPUT line for a download', () => {
    const fake = io('Need to get 3 MB of archives.');
    expect(main(['install.log'], fake)).toBe(0);
    expect(fake.logs).toEqual(['apt-fetched=true']);
  });

  it('prints the GITHUB_OUTPUT line for no download', () => {
    const fake = io('Need to get 0 B/3 MB of archives.');
    expect(main(['install.log'], fake)).toBe(0);
    expect(fake.logs).toEqual(['apt-fetched=false']);
  });

  it('prints the usage with no file named', () => {
    const fake = io('');
    expect(main([], fake)).toBe(2);
    expect(fake.errors).toEqual([USAGE]);
    expect(fake.logs).toEqual([]);
  });
});

describe('defaultIo', () => {
  it('reads the file as UTF-8', () => {
    vi.mocked(readFileSync).mockReturnValueOnce('read');
    expect(defaultIo.read('install.log')).toBe('read');
    expect(readFileSync).toHaveBeenCalledWith('install.log', 'utf8');
  });

  it('writes errors to stderr and lines to stdout', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    defaultIo.error('e');
    defaultIo.log('l');
    expect(error).toHaveBeenCalledWith('e');
    expect(log).toHaveBeenCalledWith('l');
    error.mockRestore();
    log.mockRestore();
  });
});
