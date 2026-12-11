/**
 * Posts Shyden's device sign-off for a release candidate, as a commit status on its tag's commit, through
 * the project's App (shyden-labs/repo-template#317). The CI design's Releases, step 5: before PROD, the full
 * real-device run over every device needs his sign-off, "posted by the session through the project's App
 * as a status on the tag's commit (the gate accepts it only from that App)". Run it only once he has said
 * so, from the laptop, where gh acts as the App:
 *
 *   node scripts/device-signoff.ts <owner/repo> <vX.Y.Z tag or full commit SHA> --devices "<every device, comma-separated>"
 *
 * A library names the commit, because pushing its tag starts the release gate, which already expects the
 * sign-off (shyden-labs/repo-template#318). Every other kind names the tag.
 *
 * It reads the status back and fails unless the newest one under the context is a success an App posted.
 */
import { execFileSync } from 'node:child_process';
import { runIfEntry } from './cli.ts';
import { toolPath } from './tools.ts';

/** The status context the PROD gate reads (shyden-labs/repo-template#319): one name, used by both. */
export const SIGNOFF_CONTEXT = 'release / device-sign-off';

export const USAGE =
  'usage: node scripts/device-signoff.ts <owner/repo> <vX.Y.Z tag or full commit SHA> --devices "<device>, <device>, ..."';

/** GitHub's limit on a status's description. */
const DESCRIPTION_LIMIT = 140;

/** The status's description, naming the devices; refuses one GitHub would cut short. */
export function signoffDescription(devices: string): string {
  const description = `Shyden signed off every device: ${devices}`;
  if (description.length > DESCRIPTION_LIMIT) {
    throw new Error(`the description is over ${DESCRIPTION_LIMIT} characters, GitHub's limit; shorten the device names`);
  }
  return description;
}

interface Status {
  context: string;
  state: string;
  creator: { login: string };
}

export function main(args: string[], say: (line: string) => void = (line) => void process.stdout.write(`${line}\n`)): number {
  const [repo, tag, flag, devicesArg] = args;
  const devices = devicesArg?.trim() ?? '';
  if (
    args.length !== 4 ||
    repo === undefined ||
    tag === undefined ||
    !/^[\w.-]+\/[\w.-]+$/.test(repo) ||
    // A version tag, or a full commit SHA
    !(/^v\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(tag) || /^[0-9a-f]{40}$/.test(tag)) ||
    flag !== '--devices' ||
    devices === ''
  ) {
    throw new Error(USAGE);
  }
  const description = signoffDescription(devices);
  const gh = (ghArgs: string[]): string => execFileSync(toolPath('gh'), ghArgs, { encoding: 'utf8' });

  const sha = gh(['api', `repos/${repo}/commits/${tag}`, '--jq', '.sha']).trim();
  if (!/^[0-9a-f]{40}$/.test(sha)) throw new Error(`${tag} names no commit in ${repo} (gh answered ${JSON.stringify(sha)})`);

  gh([
    'api',
    '-X',
    'POST',
    `repos/${repo}/statuses/${sha}`,
    '-f',
    'state=success',
    '-f',
    `context=${SIGNOFF_CONTEXT}`,
    '-f',
    `description=${description}`,
  ]);

  // GitHub lists a commit's statuses newest first, so the first one under the context is the one that counts.
  const statuses = JSON.parse(gh(['api', `repos/${repo}/commits/${sha}/statuses`])) as Status[];
  const newest = statuses.find((status) => status.context === SIGNOFF_CONTEXT);
  if (newest === undefined) throw new Error(`read back: no ${SIGNOFF_CONTEXT} status on ${sha}`);
  if (newest.state !== 'success') throw new Error(`read back: ${SIGNOFF_CONTEXT} on ${sha} reads ${newest.state}, not success`);
  const poster = newest.creator.login;
  if (!poster.endsWith('[bot]')) {
    throw new Error(`read back: ${SIGNOFF_CONTEXT} on ${sha} was posted by ${poster}, not an App; the PROD gate accepts only the App`);
  }
  say(`${repo} ${tag} (${sha.slice(0, 12)}): ${SIGNOFF_CONTEXT} is success, posted by ${poster}.`);
  return 0;
}

await runIfEntry(import.meta.url, main);
