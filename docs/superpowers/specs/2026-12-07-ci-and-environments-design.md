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
- Every merge to `main` is green; nothing reaches PROD that TEST did not prove, byte for byte.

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
- `main` ruleset: pull request required; required checks pass and the branch is up to date; squash
  only; no force push or deletion; signed commits; no bypass for anyone. Required checks are pinned to
  GitHub Actions (integration id 15368).
- Every merge to `main` is green (the squashed commit passes every check on a clean install).
  Commits on a ticket branch may be red (tests written first).

### Checks on every pull request (all required)

1. Build; format, lint and type check; unit tests.
2. Coverage of new and changed code at least 90% (SonarCloud quality gate "coverage on new code";
   Google Testing Blog 2020 calls 90-99% per change reasonable). Overall coverage is reported, not gated.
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
| DEV, per ticket | `dev-<pr>.<domain>`, one per open pull request; ShyTalk: a build on Play internal testing and TestFlight internal (store-installed, so Firebase App Check accepts it) | Cloudflare Access (people); Access service tokens (CI) | Fresh D1 per preview from schema + seed, deleted with the preview; ShyTalk: shared DEV Firebase project with seeded test accounts | Every push to the ticket's branch; torn down on merge or close |
| DEV, main | `dev.<domain>`, persistent integration of `main` | Cloudflare Access | Persistent DEV database, migrated each deploy | Every merge to `main` |
| TEST | `test.<domain>`, the public beta; ShyTalk: the store beta track, its beta build pointing at ShyTalk's TEST backend | Public, with its sign-up switch | Persistent, migrated by each candidate exactly as PROD will be; never copied from PROD, for every project, ShyTalk included | A release-candidate tag `vX.Y.Z-rc.N` |
| PROD | The live product; ShyTalk: the store | Public | Production | A release tag `vX.Y.Z`, after Shyden's approval |

- GitHub environments: `dev` (any branch), `test` (only `-rc` tags), `production` (release tags, Shyden
  the required reviewer, holding the only production credentials). The PROD gate refuses `-rc` tags
  itself, since tag patterns cannot exclude them.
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

1. release-please (Conventional Commits) keeps the next version and `CHANGELOG.md` current on `main`,
   in pre-release mode for candidates. Semantic versioning.
2. When Shyden says a release is near, the candidate is cut: `vX.Y.Z-rc.1` on a `main` commit.
3. The tag's reusable workflow builds the release **once**, attests its provenance (GitHub artifact
   attestations; SLSA Build Level 3 when built from a reusable workflow), and keeps the build.
4. TEST: the attestation is verified, the build deployed, TEST's data migrated, the smoke run. ShyTalk:
   the candidate's beta build goes to the store beta track (TestFlight external, Play open/closed
   testing; store review may delay it by hours).
5. Before PROD, all of: every automated check on the candidate green (end-to-end, integration, smoke);
   the full real-device run over every device with Shyden's sign-off; at least 24 hours on TEST with no
   open bug labelled blocking. A fix means a new ticket merged to `main` and the next candidate (`rc.2`).
6. PROD: the gate checks the above; Shyden approves; the attestation is verified again; the **same build**
   goes live; the smoke runs. The release `vX.Y.Z` is tagged and marked latest, with user-facing release
   notes drafted by the session from the tickets' Story lines and checked before PROD; ShyTalk's build
   is promoted to the store.
7. Rollback: promote the previous release's build. Every schema change is backward-compatible
   (expand-and-contract), so the previous build runs on the new schema.
8. Urgent fix while `main` holds unreleased work: the fix merges to `main` first, is cherry-picked to a
   short-lived branch from the live tag, and goes through the same path as `vX.Y.(Z+1)-rc.1`; the branch
   is deleted after the release (trunkbaseddevelopment.com, "branch for release").

### Credentials

- OIDC wherever the provider supports it (ShyTalk's Google/Firebase: Workload Identity Federation).
- Cloudflare: one narrowly scoped API token per environment and account, created by Shyden, stored only
  in that GitHub environment, PROD's released only after his approval, rotated on a schedule; switch to
  OIDC when Cloudflare ships it. No App is needed in any deploy (marking a release and opening issues use
  the job's own token).
- Third-party actions pinned to full commit SHAs; every job granted only the permissions it uses.

### Dependencies

Dependabot: grouped weekly updates against `main`, security updates as published. Patch and minor
updates merge themselves (GitHub auto-merge) when every required check is green; majors get a session's
review.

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

## To measure before building

- That release-please produces hand-cut `vX.Y.Z-rc.N` candidates (its `prerelease-type` setting; no
  confirmed example found). Measured in a throwaway repository; if not, use git-cliff, which also works
  from Conventional Commits and computes the next version on demand.

- Cloudflare D1's database limit on the plan in use, against the most pull requests open at once
  (cap concurrent previews if needed).
- That each project's site can take its settings at deploy time; list the changes per project.
- Store review times for ShyTalk's beta track, to set expectations for the soak.

## Calls made in writing this up (not decided with Shyden; correct any)

- A candidate is cut by a hand-started workflow (`workflow_dispatch`) that a session runs once Shyden
  says; it reads release-please's next version and tags `-rc.N`.
- The tester bug label that holds a release is `blocking`.
- `shyden-labs/ci` is public, Apache-2.0, with Dependabot and the same required checks as any project.
- The library kind has no DEV previews; its end-to-end tests run in the pull request itself.
- DEV main's database is seeded once and migrated on each deploy, like TEST's.

## Left to the builder

The workflow file layout in `shyden-labs/ci`, the exact smoke checks per project (`smoke-checks.json`
stays), the seed-data format, the release-notes template, and the order of work inside each step,
provided every choice above holds and each new part is tested first.
