/**
 * Drafts a release's notes from the Story lines of every ticket that landed since the last release that went
 * live (shyden-labs/repo-template#317). The CI design's Releases, step 6: the release is marked latest "with
 * user-facing release notes drafted by the session from the Story lines of every ticket since the last
 * release that went live (a failed candidate's tickets included) and checked before PROD". Run it in the
 * project's checkout, with its tags fetched:
 *
 *   node scripts/release-notes.ts <owner/repo> <vX.Y.Z tag>
 *
 * A ticket is one this repository's commits name as `Refs #N` or `Refs <owner/repo>#N`. The last live
 * release is the newest published release that is not a pre-release, so a failed candidate's tickets are
 * read again. The draft is for the session to rewrite in the product's public voice; it is never
 * published as printed.
 */
import { execFileSync } from 'node:child_process';
import { runIfEntry } from './cli.ts';
import { toolPath } from './tools.ts';

export const USAGE = 'usage: node scripts/release-notes.ts <owner/repo> <vX.Y.Z tag>';

/** A ticket and its Story line, or null when its body has none. */
export interface Ticket {
  number: number;
  title: string;
  story: string | null;
}

/** The numbers of this repository's tickets the commit messages name, once each, smallest first. */
export function ticketsIn(messages: string[], repo: string): number[] {
  const found = new Set<number>();
  for (const message of messages) {
    for (const match of message.matchAll(/\bRefs (?:([\w.-]+\/[\w.-]+))?#(\d+)/g)) {
      const [, named, number] = match;
      if (named === undefined || named.toLowerCase() === repo.toLowerCase()) found.add(Number(number));
    }
  }
  return [...found].sort((a, b) => a - b);
}

/** The text under a body's `## Story` heading, as one line; null when there is none. */
export function storyLine(body: string): string | null {
  const section = /^## Story[ \t]*\n([\s\S]*?)(?=^## |(?![\s\S]))/m.exec(body)?.[1] ?? '';
  const line = section
    .split('\n')
    .map((part) => part.trim())
    .filter((part) => part !== '')
    .join(' ');
  return line === '' ? null : line;
}

/** The draft: one line per story with its ticket, then the tickets with no Story line. */
export function draftNotes(repo: string, tag: string, tickets: Ticket[]): string {
  if (tickets.length === 0) return `## ${tag}\n\nNo ticket landed since the last live release.\n`;
  const lines = [`## ${tag}`, ''];
  for (const ticket of tickets) if (ticket.story !== null) lines.push(`- ${ticket.story} (${repo}#${ticket.number})`);
  const without = tickets.filter((ticket) => ticket.story === null);
  if (without.length > 0) {
    lines.push('', 'Tickets with no Story line, to write by hand:', '');
    for (const ticket of without) lines.push(`- ${repo}#${ticket.number}: ${ticket.title}`);
  }
  return `${lines.join('\n')}\n`;
}

export function main(args: string[], say: (text: string) => void = (text) => void process.stdout.write(text)): number {
  const [repo, tag] = args;
  if (
    args.length !== 2 ||
    repo === undefined ||
    tag === undefined ||
    !/^[\w.-]+\/[\w.-]+$/.test(repo) ||
    !/^v\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(tag)
  ) {
    throw new Error(USAGE);
  }
  const tool = (name: 'gh' | 'git', toolArgs: string[]): string => execFileSync(toolPath(name), toolArgs, { encoding: 'utf8' });

  // Git's own failure on an unknown tag is a stack trace that names no way on (shyden-labs/repo-template#360).
  if (tool('git', ['tag', '--list', tag]).trim() === '') {
    process.stderr.write(
      `No tag ${tag} in this checkout. If it is on GitHub, run \`git fetch --tags\`; to draft before the release, tag HEAD locally first with \`git tag ${tag}\`.\n`,
    );
    return 1;
  }

  const live = JSON.parse(
    tool('gh', ['release', 'list', '-R', repo, '--exclude-drafts', '--exclude-pre-releases', '--limit', '1', '--json', 'tagName']),
  ) as { tagName: string }[];
  const range = live[0] === undefined ? tag : `${live[0].tagName}..${tag}`;
  const messages = tool('git', ['log', '--format=%B%x00', range]).split('\0');

  const tickets = ticketsIn(messages, repo).map((number): Ticket => {
    const issue = JSON.parse(tool('gh', ['issue', 'view', String(number), '-R', repo, '--json', 'title,body'])) as {
      title: string;
      body: string;
    };
    return { number, title: issue.title, story: storyLine(issue.body) };
  });
  say(draftNotes(repo, tag, tickets));
  return 0;
}

await runIfEntry(import.meta.url, main);
