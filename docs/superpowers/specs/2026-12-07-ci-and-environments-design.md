# CI and environments: design

Decided with Shyden on 2026-12-06 and 2026-12-07 (shyden-labs/repo-template#286, the doc
"CI and release process vs industry standards", and this conversation). Applies to every Shyden Labs
project. Rule for every choice below: where an industry standard exists, it is adopted, with its
source; questions were asked only where none exists or it leaves a real choice.

## Intent

Shyden's words: "the entire ci process needs to be redone before moving on with anything else" and
"make sure everything adheres to industry standards where possible". Two days of churn (a two-branch
model with back-merges, an App to move `main`, a release cut, custom change-log and DEV-gate code)
came from a home-grown process. The aim is one standard process, kept in one place, that every
project runs the same way, so CI stops consuming the work it exists to support.

## Goals

- One release flow for every project: a ticket is tried on its own DEV, merged to `main`, released as
  a candidate to a public TEST, then promoted unchanged to PROD with Shyden's one approval.
- Industry-standard parts throughout, each with its source.
- The CI lives once (shared reusable workflows) and reaches every project by version, not by copying.
- Every merge to `main` is green; nothing reaches PROD that TEST did not prove, byte for byte (ShyTalk's
  app: the store build of the same commit as the tested beta build).

## Non-goals

- Monitoring and alerting after PROD deploys (part of continuous delivery per DORA, but a follow-up).
- Product work of any kind until the rollout reaches a project.
- Rewriting Shyden's quality rules that are not about CI (tests first, real-input tests, device rules).

## Anti-goals (failure even if it works)

- A second home-grown mechanism where a standard tool exists.
- Any project drifting from the shared workflows by hand edits.
- A build reaching PROD that is not the one TEST tested (ShyTalk's app: not built from the same commit
  as the tested beta build), or with unverified provenance.
- Long-lived credentials where the provider supports OIDC.

## Constraints

- Shyden is the only person; agents act as each project's GitHub App, never as Shyden; only Shyden
  creates keys, Apps, store accounts and Cloudflare Access setups; agents never type keys into fields.
- Shyden lives in Indonesia, which blocks `workers.dev` (and the design assumes `pages.dev` too):
  nothing a person opens is on those hosts.
- GitHub Free/Team, not Enterprise: no organization-required workflows. Repositories are public.
- Two owners: `shyden-labs` and `ShydenMcM` (steadyhand).
- Cloudflare: each product has a PROD account and a non-prod (DEV+TEST) account; Cloudflare's free
  certificate covers one subdomain level; Cloudflare has no OIDC for API tokens yet (cloudflare/workers-sdk#11434).
- The 8 GB laptop: one test run at a time (the machine-wide queue stays for unit-test runs).
- Free plans by choice: Cloudflare free (10 D1 databases, 100 Workers per account), SonarCloud free (its
  standard gate only), Codecov free for public repositories. Every repository is public (measured
  2026-12-07), which required reviewers and artifact attestations need on these plans.

## Approaches considered

**Branching.** git-flow (`develop` + `main`, today's) against GitHub flow with tagged releases.
git-flow's author advises continuous-delivery teams to use GitHub flow instead (nvie.com, note of
2020); DORA lists trunk-based development as a core capability. Chosen: GitHub flow.

**TEST cadence.** Every merge to TEST (internal-staging standard) against release candidates (the
public-beta standard: Chrome/Firefox channels, store beta tracks). TEST is public, so: release candidates.

**Shared CI.** Copying from repo-template (today, drifts) against reusable workflows in one public
repository, versioned, updated by Dependabot (GitHub's standard without Enterprise). Chosen: reusable workflows.

**Rollout.** Big bang, pilot-then-all, or pilot then one repository at a time (standard staged rollout).
Chosen: pilot then one by one.

## The process

### Branches and merges

- One branch, `main`, the default. Each ticket's branch comes off `main`.
- Pull requests are squash-merged; the squash commit takes the pull request's title.
- `main` ruleset: pull request required; required checks pass; squash only; no force push or deletion;
  signed commits; no bypass for anyone. Required checks are pinned to GitHub Actions (integration id
  15368).
- Merges go through GitHub's merge queue, which tests each pull request merged onto the latest `main`
  before it lands (available on public repositories owned by an organization: the six `shyden-labs`
  repositories). The shared workflows also run on `merge_group`. steadyhand, owned by a personal account,
  has no merge queue and requires branches to be up to date instead.
- Every merge to `main` is green (the squashed commit passes every check on a clean install).
  Commits on a ticket branch may be red (tests written first).

### Checks on every pull request (all required)

1. Build; format, lint and type check; unit tests.
2. Coverage of new and changed code at least 90%, enforced by Codecov's patch coverage check (free for
   public open-source repositories; Google Testing Blog 2020 calls 90-99% per change reasonable).
   SonarCloud's free plan cannot hold a custom gate (Team/Enterprise only, per Sonar's docs), so it runs
   its standard "Sonar way" gate for everything else. Overall coverage is reported, not gated.
3. Dependency review (`actions/dependency-review-action`): no new dependency with a known
   vulnerability, and a deny list carrying Shyden's licence rule (GPL, AGPL, SSPL, unknown).
4. CodeQL code scanning; secret scanning with push protection; SonarCloud's other conditions.
5. The title's Conventional Commits type (`fix:`, `feat:`, `!` for breaking).
6. End-to-end and integration tests against the ticket's own DEV (ShyTalk: against the Firebase
   Emulator Suite).

Dependabot pull requests run the same checks, with GitHub's Dependabot secrets holding only what a DEV
preview and the scans need.

### Environments

| Environment | What it is | Who reaches it | Data | Deployed by |
| --- | --- | --- | --- | --- |
| DEV, per ticket | `dev-<pr>.<domain>` (one subdomain level, which Cloudflare's free certificate covers), its own Worker on an exact custom domain (custom domains take no wildcards), one per open pull request, capped per project (Cloudflare free plan: 10 D1 databases and 100 Workers per account, so about 6 to 8 previews beside DEV main and TEST; Shyden chose to stay free); ShyTalk: a build on Play internal testing and TestFlight internal (store-installed, which Firebase App Check's Play Integrity provider requires; to be measured) | Cloudflare Access (people); Access service tokens (CI) | Fresh D1 per preview from schema + seed, deleted with the preview; ShyTalk: shared DEV Firebase project with seeded test accounts | Every push to the ticket's branch; torn down on merge or close |
| DEV, main | `dev.<domain>`, persistent integration of `main` | Cloudflare Access | Persistent DEV database, migrated each deploy | Every merge to `main` |
| TEST | `test.<domain>`, the public beta; ShyTalk: the store beta track, its beta build pointing at ShyTalk's TEST backend | Public, with its sign-up switch | Persistent, migrated by each candidate exactly as PROD will be; never copied from PROD, for every project, ShyTalk included | A release `vX.Y.Z` while it is a GitHub pre-release (the candidate) |
| PROD | The live product; ShyTalk: the store | Public | Production | Promotion of that same release's build, after Shyden's approval; the release is then marked latest |

- GitHub environments: `dev` (any branch), `test` and `production` (release tags `v*` only;
  `production` has Shyden as the required reviewer, available on public repositories on every plan, and
  holds the only production credentials). The PROD gate refuses a release that has not passed on TEST.
- Settings differ by environment at deploy time, never baked into a build (twelve-factor config), so
  one build serves TEST and PROD.
- The one exception is ShyTalk's app, whose backend address is built in. There is no industry standard
  for which backend a mobile beta uses (Apple's forums leave it open; a security guide and Telegram keep
  testers on a separate test backend), so Shyden chose (2026-12-07): the beta uses ShyTalk's TEST
  backend. The app is built per environment from the same commit (Android product flavors, iOS build
  configurations, the usual mobile practice): the beta build points at TEST, the store build at PROD,
  both attested. The store build is checked on the internal track against PROD (smoke) before Shyden
  approves, since it is not byte-identical to the tested beta build. TestFlight builds use Apple's
  production push service, so ShyTalk's TEST backend sends pushes with production push credentials.
- ShyTalk's DEV app reaches its DEV backend through Firebase App Check and normal sign-in with DEV
  accounts. ShyDesk's embed: public static widget files, and a DEV API accepting only listed DEV origins
  with the DEV embed key. Every human-facing DEV page is behind Cloudflare Access. The DEV pass is retired.
- A smoke test runs after every deploy (each DEV preview, DEV main, TEST, PROD); a failed one fails that
  deploy.

### Releases

release-please's standard flow (Conventional Commits; semantic versioning):

1. release-please keeps a release pull request open on `main` with the next version and the
   `CHANGELOG.md` entries. It opens and updates that pull request with the project's App token, because
   a pull request opened with the job's own token starts no workflows, so its checks could never run
   (GitHub docs). The App holds contents and pull-request write, and no rule bypass.
2. When Shyden says a release is near, the release pull request is merged after its checks pass. That
   merge **is** cutting the candidate: release-please tags `vX.Y.Z` and creates the GitHub release as a
   **pre-release**.
3. The tag's reusable workflow builds the release **once**, attests its provenance (GitHub artifact
   attestations; SLSA Build Level 3 when built from a reusable workflow), and keeps the build.
4. TEST: the attestation is verified, the build deployed, TEST's data migrated, the smoke run. ShyTalk:
   the beta build of the same commit goes to the store beta track (TestFlight external, Play open or
   closed testing; store review may delay it by hours).
5. Before PROD, all of: every automated check on the candidate green (end-to-end, integration, smoke);
   the full real-device run over every device with Shyden's sign-off; at least 24 hours on TEST with no
   open bug labelled blocking. A failed candidate is never promoted: the fix is a new ticket merged to
   `main`, and the next release pull request makes the next version (`vX.Y.Z+1`).
6. PROD: the gate checks the above; Shyden approves; the attestation is verified again; the **same build**
   goes live (ShyTalk: the store build of the same commit, smoke-checked against PROD on the internal
   track first); the smoke runs. The GitHub release is then marked latest and no longer a pre-release,
   with user-facing release notes drafted by the session from the tickets' Story lines and checked
   before PROD.
7. Rollback: promote the previous release's build. Every schema change is backward-compatible
   (expand-and-contract), so the previous build runs on the new schema.
8. Urgent fix while `main` holds unreleased work: the fix merges to `main` first, is cherry-picked to a
   short-lived branch from the live tag, where release-please makes the patch release; it goes through
   the same path; the branch is deleted after the release (trunkbaseddevelopment.com, "branch for
   release").

### Credentials

- OIDC wherever the provider supports it (ShyTalk's Google/Firebase: Workload Identity Federation).
- npm (playwright-devices): trusted publishing with OIDC, no npm token; provenance is published
  automatically (generally available since 2025-07-31).
- Cloudflare: one narrowly scoped API token per environment and account, created by Shyden, stored only
  in that GitHub environment, PROD's released only after his approval, rotated on a schedule; switch to
  OIDC when Cloudflare ships it.
- The project's App is used only by release-please (above) and to put Dependabot's green updates in the
  merge queue (Dependencies, below), each from a job that runs no pull request's code. No deploy uses an App: marking a release
  and opening issues use the job's own token. Secrets reach reusable workflows explicitly, never with
  `secrets: inherit` (same-organization only, and it exposes every secret).
- Dependabot's pull requests get only GitHub's Dependabot secrets, holding what a DEV preview and the
  scans need.
- Cloudflare Access service tokens (CI's way through Access, sent as two request headers) are long-lived,
  so they rotate on the same schedule as the Cloudflare tokens.
- Third-party actions pinned to full commit SHAs; every job granted only the permissions it uses.

### Dependencies

Dependabot: grouped weekly updates against `main`, security updates as published. Patch and minor
updates merge themselves when every required check is green; majors get a session's review. Putting a
pull request in the merge queue needs the App token (the job's own token cannot), so it is done by a
separate workflow started by `workflow_run` once the checks finish, which never runs the pull request's
code and reads only GitHub's own data about it (its author and Dependabot's update type), never files
or artifacts its run produced (GitHub's guidance: a `workflow_run` job holds secrets); the App key never sits in a Dependabot secret, where an updated dependency's install script could
read it (GitHub Security Lab's "preventing pwn requests" pattern).

### The laptop

A pre-commit hook formats and lints the changed files only (seconds). Everything else runs in CI. The
machine-wide queue stays for unit-test runs.

### Where the CI lives

- A new public repository, `shyden-labs/ci`, holds the reusable workflows, versioned with semver tags,
  in three kinds: **web app on Cloudflare** (shyden.co.uk, Yawelo Idle, ShyDesk; steadyhand when it
  hosts), **mobile app on the store tracks** (ShyTalk), **library on npm** (playwright-devices, with npm
  provenance and no environments; steadyhand's GitHub-release path until it hosts).
- Each project keeps only small caller workflows plus its own build, deploy and seed commands.
  Dependabot moves each project to new versions of `shyden-labs/ci`. Secrets are passed explicitly
  (`secrets: inherit` does not cross owners).
- repo-template becomes the starter that calls the shared workflows.

### Start over (Shyden, 2026-12-07: "remove all existing workflows and start over ... it needs to be cleaned up properly")

Every project's existing CI is removed, not migrated: all 55 workflow files counted on 2026-12-07
(repo-template 6, ShyTalk 9, Yawelo Idle 13, shyden.co.uk 14, ShyDesk 6, playwright-devices 4,
steadyhand 3), the scripts and tests that exist only to support them, and CI git hooks. Each project
then gets only the shared callers and its own build, deploy and seed commands.

Seven of those workflows run on a schedule and may hold duties that must never stop silently:
ShyTalk `door-count-trigger`; Yawelo Idle `dependabot-daily`, `dev-behind-develop`, `npm-audit-daily`;
shyden.co.uk `access-expiry`, `dependabot-failures`, `waiting-reports`. Each is listed with what it
does; one still needed is rebuilt on the new base and switched over with no gap; one no longer needed
(for example `dev-behind-develop`, with `develop` gone) is removed and recorded.

### Removed

`develop` and everything for two branches (the back-merge, develop-history, the pre-push merge of
`main`, the App that moved `main` and its bypass rulesets), the release cut, the DEV pass, our change-log
scripts, the pre-push checks, and tests that read documentation wording.

## Rollout

1. Build `shyden-labs/ci` and prove every path in repo-template with its rehearsal site.
2. Pilot: shyden.co.uk (live site, D1), switched between its releases.
3. Then one project at a time, each by its own session from the shared workflows: Yawelo Idle, ShyDesk,
   playwright-devices, steadyhand, ShyTalk (last: the mobile kind needs Shyden's store setup).
4. Other projects stay frozen until their turn. Each switch is reversible until its first release on the
   new process.

## Shyden's setup, per project (cannot be done by an agent)

- Cloudflare Access on the non-prod account for `dev.<domain>` and `dev-*.<domain>`, and its CI service token.
- Each environment's scoped Cloudflare token.
- For ShyTalk: store developer accounts, beta tracks, upload keys; Firebase Workload Identity Federation.
- Running the ruleset setup (admin rights) and deleting `develop` after each switch.
- Confirming Dependabot alerts and security updates are on.
- Installing Codecov's GitHub App on each repository (free for public repositories).
- Storing each project's App key for release-please (contents and pull-request write, no bypass).
- For playwright-devices: adding the trusted publisher on npmjs.com.
- Each non-prod Cloudflare account stays on the free plan (his choice); the preview cap follows it.

## To measure before building

- That a release-signed ShyTalk build installed from Play internal testing passes Firebase App Check's
  Play Integrity provider (documented for Play-distributed apps; the internal track is inferred, not
  confirmed), and the same for TestFlight internal with App Attest.
- Each non-prod Cloudflare account's current D1 and Worker counts, to set each project's preview cap.
- That each project's site can take its settings at deploy time; list the changes per project.
- Store review times for ShyTalk's beta track, to set expectations for the soak.
- That release-please's release pull request passes through GitHub's merge queue and still tags the
  release (squash merges are documented to work; the merge queue is not documented either way).

## Calls made in writing this up (not decided with Shyden; correct any)

- A candidate is cut by merging release-please's release pull request, which a session does once
  Shyden says.
- The tester bug label that holds a release is `blocking`.
- `shyden-labs/ci` is public, Apache-2.0, with Dependabot and the same required checks as any project.
- The library kind has no DEV previews; its end-to-end tests run in the pull request itself.
- DEV main's database is seeded once and migrated on each deploy, like TEST's.

## Left to the builder

The workflow file layout in `shyden-labs/ci`, the exact smoke checks per project (`smoke-checks.json`
stays), the seed-data format, the release-notes template, and the order of work inside each step,
provided every choice above holds and each new part is tested first.
