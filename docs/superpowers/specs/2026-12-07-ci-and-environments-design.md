# CI and environments: design

Decided with Shyden on 2026-12-06 and 2026-12-07 (shyden-labs/repo-template#286, the doc "CI and
release process vs industry standards", and the design conversation). Applies to every Shyden Labs
project. Rules for every choice below: where an industry standard exists it is adopted, with its source;
Shyden was asked only where none exists or it leaves a real choice; every service is free; every fact
about a project was measured on 2026-12-07, not assumed.

## Intent

Shyden: "the entire ci process needs to be redone before moving on with anything else", "make sure
everything adheres to industry standards where possible", "keep it reliable and free", and "remove all
existing workflows and start over". Two days of churn came from a home-grown process (two long-lived
branches, back-merges, an App moving `main`, a release cut, our own change-log and DEV-gate code). The
aim is one standard process, written once in repo-template and copied into every project, so CI stops
consuming the work it exists to support.

## Goals

- One release flow for every project: a ticket is tried on its own DEV, merged to `main`, released as a
  candidate to a public TEST, then promoted unchanged to PROD with Shyden's one approval.
- Industry-standard parts throughout, each with its source; free services only.
- The CI is written once, in repo-template, proven there by its self-test, and each project gets its own
  copy from it (Shyden, 2026-12-07: "each project will get it's own copy, taken from the template").
- Every merge to `main` is green; nothing reaches PROD that TEST did not prove, byte for byte (ShyTalk's
  future app: the store build of the same commit as the tested beta build, see The other kinds).
- Nothing we rely on stops silently.

## Non-goals

- Monitoring and alerting after PROD deploys (part of continuous delivery per DORA; a follow-up).
- Product work of any kind until the rollout reaches a project.
- Shyden's quality rules that are not about CI (tests first, real-input tests, device rules) stay as they are.
- Building the mobile kind before ShyTalk's native app work starts (its shape is recorded below).

## Anti-goals (failure even if it works)

- A second home-grown mechanism where a standard tool exists.
- A build reaching PROD that is not the one TEST tested (for ShyTalk's future app, not built from the same
  commit), or with unverified provenance.
- Long-lived credentials where the provider supports OIDC.
- A paid plan or service added by CI.

## What the projects are (measured 2026-12-07)

| Project | What it ships | Kind |
| --- | --- | --- |
| shyden.co.uk | Web app on Cloudflare Workers, D1 migrations; live | Web app |
| Yawelo Idle | Web app on Cloudflare Workers, D1 migrations; live | Web app |
| ShyDesk | Web app on Cloudflare Workers, D1 migrations, an embeddable widget; live | Web app |
| ShyTalk | Web app on Cloudflare Workers (Astro, better-auth, migrations). A native app (React Native + Expo, shipped as updates to the existing store apps `com.shyden.shytalk`) is planned, not started; Firebase only for its future Android push | Web app now; mobile later |
| playwright-devices | Library published to npm | Library |
| steadyhand | Becoming a Chrome extension (Python packages kept as reference only); nothing released | Browser extension |
| repo-template | The starter and the CI's source; its rehearsal site is removed in the start-over, so it hosts nothing | Starter |

No project uses Firebase as a backend and no native app exists today (measured on each `develop`).

## Constraints

- Shyden is the only person. Agents act as each project's GitHub App, never as Shyden. Only Shyden
  creates keys, Apps, store and Chrome Web Store accounts and Cloudflare Access setups; agents never type
  keys into fields.
- Shyden lives in Indonesia, which blocks `workers.dev` (the design assumes `pages.dev` too): nothing a
  person opens is on those hosts. Server-to-server calls to them are fine.
- No GitHub Enterprise feature is used (the organization's plan is not readable by the App, so the design
  does not depend on it): no organization-required workflows. All seven repositories are public
  (measured), which required reviewers, artifact attestations, CodeQL and dependency review need on
  non-Enterprise plans.
- Two owners: `shyden-labs` and `ShydenMcM` (steadyhand).
- Cloudflare, per product: a production account that owns the product's domain, and a non-prod account
  for DEV and TEST (ShyTalk's confirmed as its own by its session; whether shyden.co.uk, Yawelo Idle and
  ShyDesk share one, "Shyden Labs Non-Prod", is measured before building, since sharers share its limits). A Worker's custom
  domain must be in the account that owns the domain; custom domains take no wildcards. The free
  certificate covers one subdomain level. Cloudflare has no OIDC for API tokens yet
  (cloudflare/workers-sdk#11434).
- Free plans by choice (free, not all open source: GitHub, Cloudflare, SonarCloud and Codecov are hosted
  services under their own terms; every tool CI runs is open source except CodeQL, whose command line is
  free for public repositories under GitHub's CodeQL terms while its queries are MIT): Cloudflare free (10 D1 databases and 100 Workers per account), SonarCloud free (its
  standard gate only; custom gates are Team/Enterprise), Codecov free for public repositories, GitHub
  Actions free for public repositories. The only fees are store fees that shipping requires anyway
  (ShyTalk's existing store apps; Chrome Web Store's one-time $5 registration when steadyhand publishes).
- The 8 GB laptop: one test run at a time (the machine-wide queue stays for unit-test runs).

## Approaches considered

**Branching.** git-flow (`develop` + `main`, today's) against GitHub flow with tagged releases. git-flow's
author advises continuous-delivery teams to use GitHub flow instead (nvie.com, 2020 note); DORA lists
trunk-based development as a core capability. Chosen: GitHub flow.

**TEST cadence.** Every merge to TEST (the internal-staging standard) against release candidates (the
public-beta standard: Chrome/Firefox channels, store beta tracks). TEST is public, so: release candidates.

**Keeping pull requests current.** GitHub's merge queue against "require branches to be up to date"
(both standard). The queue needs every required check to report on its merged commit, undocumented for
Codecov and SonarCloud, and personal repositories cannot have one. Chosen: up to date, in all seven.

**Where each project's CI comes from.** Each project's own copy taken from repo-template (how GitHub template repositories work: a
repository created from a template "starts with a single commit", with "unrelated histories", GitHub
docs) against reusable workflows called across
repositories and updated by Dependabot. Chosen: the copy (Shyden, 2026-12-07: "each project will get it's own copy, taken from the template"). A later template fix reaches a
project only when its session copies it in.

**Rollout.** Big bang, pilot-then-all, or pilot then one repository at a time (standard staged rollout).
Chosen: pilot then one by one.

## The process

### Branches and merges

- One branch, `main`, the default. Each ticket's branch comes off `main`.
- Pull requests are squash-merged; the squash commit takes the pull request's title (repository setting).
- `main` ruleset, identical in all seven: pull request required; required checks pass and the branch is up
  to date with `main`; squash only; no force push or deletion; signed commits; no bypass for anyone. A
  second ruleset on `hotfix/*` has the same rules except deletion, since a hotfix branch is deleted once its
  fix is released.
- Each required check is pinned to the app that posts it: GitHub Actions (integration id 15368) for our
  jobs, Codecov's app for its patch status, SonarCloud's app for its gate; CodeQL is required through each
  ruleset's code-scanning rule. A check posted by any other app does not count.
- Every merge to `main` is green (the squashed commit passes every check on a clean install). Commits on a
  ticket branch may be red (tests written first).

### Checks on every pull request (all required)

1. Build; format, lint and type check; unit tests.
2. Coverage of new and changed code at least 90%: Codecov's patch status (free for public repositories;
   Google Testing Blog 2020 calls 90-99% per change reasonable). SonarCloud runs its free standard
   "Sonar way" gate for everything else. Overall coverage is reported, not gated.
3. Dependency review (`actions/dependency-review-action`): no new dependency with a known vulnerability,
   and Shyden's licence rule as a block list (`deny-licenses`: GPL, AGPL and SSPL, in their current SPDX
   identifiers and the deprecated ones packages still declare, such as `GPL-3.0`; every other licence is
   allowed) (Shyden, 2026-12-07: "only block things that should be blocked. blacklist, not whitelist"). The action's README marks `deny-licenses` deprecated for possible removal in its
   next major version (actions/dependency-review-action#938); it works in the current one, and the
   Dependabot pull request for that next major version is held for a session's review, which keeps the
   block list working before it merges. How the action treats an undetected licence is measured by the
   self-test.
4. CodeQL code scanning; secret scanning with push protection.
5. The title's Conventional Commits type (`fix:`, `feat:`, `!` for breaking), checked by the widely
   used `amannn/action-semantic-pull-request`. The ticket goes at the end as `(Refs #N)`, never right
   after the type: GitHub closes an issue on "fix: #N" (Shyden's rule; his `no-closing-keywords` hook
   refuses that form).
6. End-to-end and integration tests: web apps against the ticket's own DEV; the library and the extension
   in the pull request itself (Playwright loads the built extension in Chromium).
7. The workflow checks: GitHub's workflow checker, shellcheck, zizmor and the lockfile check (see Checking
   the CI itself).

Dependabot's pull requests run the same checks, with GitHub's Dependabot secrets holding only what a DEV
preview and the scans need.

### Environments (web apps)

| Environment | Address | Who reaches it | Data | Deployed by |
| --- | --- | --- | --- | --- |
| DEV, per ticket | `<pr>.dev.<domain>` | Cloudflare Access (people); Access service tokens (CI) | Its own D1 database from schema and seed data, deleted with the preview | Every push to the ticket's branch; torn down on merge or close |
| DEV, main | `dev.<domain>` | Cloudflare Access | Persistent DEV database, seeded once, migrated each deploy | Every merge to `main` |
| TEST | `test.<domain>`, the public beta | Public, with its sign-up switch | Persistent, migrated by each candidate exactly as PROD will be; never copied from PROD | A release `vX.Y.Z` while it is a GitHub pre-release |
| PROD | The product's address | Public | Production | Promotion of that same release's build, after Shyden's approval |

How the non-prod addresses work (standard DNS delegation, free):

- The production account owns the product's domain. It delegates two subdomains, `dev.<domain>` and
  `test.<domain>`, as child zones to the non-prod account with NS records (Cloudflare's subdomain setup,
  available on the free plan). Each child zone gets its own free certificate, which covers its apex and
  one level below, so `dev.<domain>`, `<pr>.dev.<domain>` and `test.<domain>` are all covered.
- Every non-prod Worker then uses an exact custom domain in its own account: DEV main on `dev.<domain>`,
  each preview on `<pr>.dev.<domain>` (created and deleted with the preview; custom domains take no
  wildcards), TEST on `test.<domain>`. Cloudflare Access in the non-prod account protects `dev.<domain>` and
  `*.dev.<domain>`.
- Every Worker sets `"workers_dev": false` and `"preview_urls": false` (Cloudflare's documented way to
  answer only on its own domain), so nothing is reachable around Access.
- Measured first: that a child zone can live in a different account on the free plan (the docs show
  delegation on every plan but do not state the cross-account case). If it cannot, the fallback is one
  front-door Worker in the production account on a route `*-dev.<domain>/*`, forwarding server to server
  to the non-prod Workers, each of which then checks the Access token the door passes on.
- Open previews are capped per product by the free plan (10 D1 databases and 100 Workers per non-prod
  account, beside DEV main and TEST): about 6 to 8 at once. GitHub Actions has no counting lock, so a
  preview deploy over the cap fails at once naming the pull requests holding the slots (fail fast naming
  the holder, never retry), and is run again once one closes.
- A scheduled sweep deletes any preview whose pull request is closed, so a failed teardown never holds a
  slot.
- Pull requests from forks get no secrets, so no preview and no end-to-end run; an outside contribution is
  merged by re-creating its branch in the repository.

Around all environments:

- GitHub environments are only the three places we deploy to (Shyden, 2026-12-07: "environments should be things we deploy to ... the only environments are DEV, TEST, PROD"): `dev` (any branch), `test`
  and `prod` (release tags `v*` only). `prod`
  has Shyden as the required reviewer and holds the only production credentials.
- Settings differ by environment at deploy time, never baked into a build (twelve-factor config), so one
  build serves TEST and PROD.
- ShyDesk's embed is loaded by other products' DEV pages, whose browsers carry no Access sign-in for
  ShyDesk's domain. So ShyDesk's DEV widget files and embed API paths get a Cloudflare Access Bypass
  policy (Access's standard per-path exception) and are protected the way any embeddable widget is: the
  API accepts calls only from listed DEV origins (`*.dev.<domain>` of each product embedding it) with the
  DEV embed key. Every other human-facing DEV page is behind Cloudflare Access. The DEV pass is retired.
- A smoke test runs after every deploy (each preview, DEV main, TEST, PROD); a failed one fails that
  deploy. Smoke tests are the project's Playwright tests tagged `@smoke`, run against the deployed address
  (the common post-deploy pattern), so there is one test runner, not a second home-grown one.
- Database changes use Wrangler's D1 migrations (`wrangler d1 migrations apply`). Before migrating TEST or
  PROD, the deploy saves a D1 Time Travel bookmark (Cloudflare's
  point-in-time recovery; the free plan's window is 7 or 30 days depending on the doc read, so measured);
  migrations run before the new build goes live (expand-and-contract), and a failed one is restored from
  that bookmark.
- One deploy at a time per environment (GitHub concurrency groups, never cancelling a running deploy).

### Releases

A release is a version tag on `main`, the standard tag-triggered release, with no key in CI (Shyden, 2026-12-07: "we shouldn't need a key to make a release. we can just tag a release from main"):

1. Each change's title says its kind (Conventional Commits), so the next version follows semantic
   versioning's rules: a breaking change raises the major number, a feature the minor, a fix the patch.
2. When Shyden says a release is near, a session pushes the tag `vX.Y.Z` on `main`'s latest commit, acting
   as the project's App from the laptop as it does for all its GitHub work. A tag pushed with a CI job's own
   token would start no workflows (GitHub docs); one pushed by the App does, so the release's build starts
   on `push: tags: v*` with no key in CI.
3. The tag's reusable workflow builds the release once (for a Worker: the bundled output, later deployed
   unchanged with `wrangler deploy --no-bundle`, since TEST and PROD are Workers in different accounts and
   cannot share a deployed version), attests its provenance (GitHub artifact attestations, built in the
   project's own reusable build workflow and verified with `gh attestation verify --signer-workflow` naming
   that workflow; GitHub's docs reach SLSA v1.0 Build Level 3 with a reusable workflow but do not say whether
   one in the same repository counts, so no SLSA level is claimed), then creates the GitHub pre-release with
   the build attached and GitHub's generated notes (`gh release create --verify-tag --prerelease
   --generate-notes <asset>`, which drafts, uploads, then publishes). Every repository has GitHub's immutable
   releases on (free): a published release's assets and tag can never change and GitHub adds a release
   attestation, while its title, notes, pre-release and latest marks stay editable; GitHub's documented order
   for it is draft, attach, publish, which that command follows. The build is kept as a release asset, not a
   workflow artifact: public repositories keep workflow artifacts, runs and check results at most 90 days
   (GitHub's retention, extended to checks and runs from 2026-10-01), and a rollback may need an older build.
   A release made with the job's own token starts no other workflow, so the same run goes on to TEST.
4. TEST: the attestation is verified; a Time Travel bookmark is saved and TEST's data migrated; then the
   build is deployed, the smoke run, and then the full end-to-end and integration suites run against TEST
   (TEST is where those are performed, per Shyden's flow).
5. Before PROD, all of: every automated check on the candidate green (end-to-end, integration, smoke); the
   full real-device run over every device with Shyden's sign-off, posted by the session through the
   project's App as a status on the tag's commit (the gate accepts it only from that App); at least 24 hours since the candidate's TEST deployment succeeded (read from GitHub's
   deployment record) with no open issue labelled `blocking`. Testers report through the project's
   support form; a session files each report as an issue and labels the blocking ones. A failed candidate is never promoted: the fix is a new ticket merged to
   `main`, and the next release takes the next version.
6. PROD: a session starts the promotion; the gate checks the above; Shyden approves; the attestation is
   verified again; a Time Travel bookmark is saved and PROD's data migrated; then the same build goes live
   and the smoke runs. The GitHub release is then marked latest and
   no longer a pre-release, with user-facing release notes drafted by the session from the Story lines of
   every ticket since the last release that went live (a failed candidate's tickets included) and checked
   before PROD.
7. Rollback: a failed PROD smoke starts a deploy of the previous release's build, which also waits for
   Shyden's approval (it is a PROD deploy), and he is notified. Every schema change is backward-compatible
   (expand-and-contract), so the previous build runs on the new schema.
8. Urgent fix while `main` holds unreleased work: the fix merges to `main` first, is cherry-picked to a
   short-lived `hotfix/vX.Y.Z` branch from the live tag, where a session tags the patch release (one
   above the live version) through the same path; the branch is deleted after (trunkbaseddevelopment.com, "branch for release").
   The next release from `main` takes a version above the hotfix's, which the session reads from the tags. The hotfix replaces whatever candidate was on TEST, so that candidate is then redeployed to TEST and its
   24-hour soak starts again (expand-and-contract keeps the older hotfix code working on TEST's newer
   schema meanwhile).

### The other kinds

- **Library (playwright-devices):** no DEV, TEST or soak. Pull request checks as above; the release tag is published to npm with trusted publishing (OIDC, no
  token; provenance automatic, generally available since 2025-07-31) when Shyden approves in the
  `prod` environment, from a job in the entry workflow itself, never a reusable one (npm matches the
  workflow filename registered on npmjs.com, and a report on npm/documentation#1755 found only the
  caller's filename works; PyPI documents reusable workflows as unsupported, so every registry publish
  follows this rule), and only after the gate finds every check green and the full real-device run
  with his sign-off posted on the tag's commit (his rule: no release without every device tested and
  signed off; this library drives those device runs).
- **Browser extension (steadyhand):** DEV is the built extension attached to each pull request to load
  unpacked; TEST and PROD are Chrome Web Store channels (its test channel is decided at steadyhand's
  turn); the same attested build is promoted, through the same PROD gate as a web app (checks, the full
  device run over every desktop browser the extension supports with Shyden's sign-off, the soak). The
  Chrome Web Store API credential sits in `test` and `prod`; the store's review time counts toward
  the soak.
- **Starter (repo-template):** hosts nothing, so no DEV, TEST, soak or PROD and no device run (it has no
  product to put on a device). Pull request checks 1 to 5 and 7 above plus its self-test (it has no DEV for
  end-to-end tests); a session's tag makes a normal (not pre-)
  release, which is what projects copy the CI from.
- **Mobile (ShyTalk's native app, when its work starts):** built in GitHub Actions on free runners for
  public repositories; DEV builds to Play internal testing and TestFlight internal; TEST is the store beta
  track with a build pointing at ShyTalk's TEST backend (Shyden's choice: there is no standard for a
  mobile beta's backend, and testers stay off production data); PROD is the store build of the same
  commit, smoke-checked against PROD on the internal track before Shyden approves. Push goes through
  Firebase Cloud Messaging (the dev project for DEV and TEST, the prod project for PROD); TestFlight uses
  Apple's production push service. Two store credentials, each the narrowest the store offers: an
  upload-only one in `dev` for the internal tracks (Play Console's per-app testing-track permission; App
  Store Connect's Developer role), and the full one only in `prod`.

### What every project provides, and new kinds

Every project today is Node and TypeScript (the web apps, the library, the extension, and the planned
React Native app), so the shared checks call one contract of npm scripts: `build`, `format:check`, `lint`,
`typecheck` and `test:coverage`, each failing on any finding. A project in another language, or a kind not
listed above, does not bend its build into npm scripts: its checks job is written into repo-template first,
with a passing and a failing fixture in the self-test, before that project's turn, as the mobile kind will
be. A package registry is published to with its trusted publishing where it offers one (npm does; another
registry's support is checked at its project's turn), from the entry workflow.

### Credentials

- OIDC wherever the provider supports it (npm trusted publishing; Google's store API, if measured to work).
- Cloudflare: one narrowly scoped API token per environment and account, created by Shyden, stored only in
  that GitHub environment, PROD's released only after his approval, rotated on a schedule; switch to OIDC
  when Cloudflare ships it. The delegation (or fallback front door) is Shyden's setup; CI never holds a production-account token
  outside `prod`.
- Cloudflare Access service tokens (CI's way through Access, two request headers) are long-lived and rotate
  on the same schedule.
- No CI job holds the project's App key. Sessions act as the App from the laptop, as for all their GitHub
  work: they tag releases, bring Dependabot's pull requests up to date, and post the device sign-off
  status the PROD gate reads. The only keys in CI are the deploy keys in `dev`, `test` and `prod` and the
  analysis tokens.
- Codecov uploads with OIDC (`use_oidc`, no token), except on Dependabot's pull requests, where Codecov's
  docs require its upload token as a Dependabot secret. SonarCloud's token is the one long-lived analysis
  token, also copied to Dependabot secrets.
- Every download is cached and still takes newer versions, and a job holding a secret or write
  permission restores nothing from a cache (Shyden's rule; a poisoned cache written by a pull request's
  job would otherwise run beside the secret).
- Secrets reach reusable workflows explicitly, never with `secrets: inherit` (it exposes every
  secret). Every workflow is locked in GitHub's workflow lockfile, `.github/workflows/actions.lock` (generally available on Free plans since 2026-10-28; made with
  GitHub's `gh actions-lock`, MIT), which also locks the actions each action uses, which a pin cannot reach;
  Dependabot updates the reference and the lockfile in the same pull request, and the repository's "Require
  lockfile" policy refuses an unlocked workflow. Workflows name each action by its exact version tag
  (`@v4.1.0`), GitHub's documented form with a lockfile: the lock, checked by the runner at job start, holds
  the commit, and `gh actions-lock` rewrites SHA references to tags (github/gh-actions-lock#264), so the
  SHA-pin rule and the lockfile cannot both hold; zizmor's pinning audits stand down for locked workflows (its
  docs). Actions in `.github/actions/`, which a lockfile cannot cover, keep full-SHA pins (Shyden chose the
  lockfile with exact tags, 2026-12-07). Every job is granted only the permissions it uses.

### Dependencies

Dependabot: grouped weekly updates against `main`, security updates as published. Every updater sets a
`cooldown` of 7 days (zizmor's `dependabot-cooldown` audit and its default; a hijacked release is usually
taken down within days), which delays version updates only: "The `cooldown` option is only available for
*version* updates, not *security* updates" (GitHub's Dependabot options reference). Patch and minor updates
merge themselves when every required check is green; majors get a session's review.

- Switching auto-merge on follows GitHub's documented pattern ("Automate Dependabot with Actions"):
  `dependabot/fetch-metadata` reads the update type, then `gh pr merge --auto --squash` (squash, as the ruleset allows only squash; GitHub's example uses
  `--merge`) with the job's own token
  (contents and pull-request write). It runs none of the pull request's code, runs on `pull_request` (not
  `pull_request_target`, per GitHub's guide), and recognises Dependabot by the pull request's author
  (`github.event.pull_request.user.login`), since `github.actor` can be spoofed (zizmor's `bot-conditions`).
- A merge made through the job's own token starts no workflow (GitHub: events triggered by the
  `GITHUB_TOKEN` "will not create a new workflow run", except `workflow_dispatch` and `repository_dispatch`),
  and an auto-merge switched on with that token is reported to merge the same way (GitHub's auto-merge docs
  do not say; field reports such as scttfrdmn/objectfs#584 and Niqnil/rustrade#403 do; measured on the
  pilot's first auto-merge). So an auto-merged Dependabot update starts neither the
  DEV main deploy nor its preview's teardown. The teardown is caught by the scheduled sweep. The update was
  already deployed and tested on its own preview; DEV main takes it at the next merge. (Shyden chose this,
  rather than a key in CI, 2026-12-07.)
- Dependabot's own docs disagree on whether it updates a pull request that falls behind `main`, and an
  update made by a CI job's own token would start no checks. So a session brings any Dependabot pull
  request that is behind up to date (`gh pr update-branch`, as the App), which starts its checks.

### Nothing stops silently

- Dead-man's-switch monitoring with Healthchecks.io (free for 20 checks, free Business plan for open
  source; BSD-licensed code): every scheduled job pings its check when it succeeds, and a missed or failed
  ping emails Shyden after its grace time (Shyden chose email, 2026-12-07). This also catches GitHub
  silently disabling a scheduled workflow after 60 days without repository activity (GitHub docs).
- Scheduled jobs: the preview sweep, the token-expiry check, and each rebuilt job below.
- Token expiry: reading a production token's expiry means using it, which would wait for Shyden's approval
  every day. So when he creates a token he records its expiry date as a plain (non-secret) repository variable
  (not an environment variable, which only jobs using that environment can read, and a `prod` job
  would wait for his approval); a daily job reads those dates and fails, which emails him through its check, a month before
  one passes (shyden.co.uk's `access-expiry` job does this today for one token).

### Checking the CI itself

The template's workflows and each project's copy are checked on each pull request by three tools.
GitHub's own workflow checker, `@actions/languageservice` (MIT; the engine of GitHub's VS Code extension),
checks correctness: keys, `${{ }}` expressions and contexts, `needs:`, cron, and the inputs passed to actions
and reusable workflows. shellcheck (GPL-3.0, only run, never shipped) checks every bash or sh `run:` script.
zizmor checks security: injection, permissions, unpinned actions, risky triggers. GitHub's checker is a library
with no command line, so a small script of ours runs it and feeds the scripts to shellcheck. All three cover
workflows and the repository's own actions (`.github/actions/`). zizmor's action runs with
`advanced-security: false` and `annotations: true`: its default uploads findings to code scanning and never
fails the job (its README), which would leave a required check green over a finding; this way a finding
fails the job and still shows on the pull request's lines. GitHub's lockfile verify action
(`github/gh-actions-lock`, `verify`) checks the lockfile against the workflows on every pull request. No industry
standard set exists; actionlint was dropped on 2026-12-07 (no upstream commit since 2026-04-19, and it rejects
the `$/` form). Workflows call actions and reusable workflows in their own repository with `$/`, GitHub's
recommended form (changelog, 2026-07-30). They replace our own tests that read workflow files. Every required check runs on every pull
request, documentation-only changes included, so a required check never sits skipped or pending. The
only conditional job is Dependabot's auto-merge, which runs for Dependabot alone and is not required.

### The laptop

A pre-commit hook formats and lints the changed files only (seconds), with the standard husky and
lint-staged. Everything else runs in CI. The
machine-wide queue stays for unit-test runs.

### Where the CI lives

- repo-template holds the CI (Shyden, 2026-12-07: "the point of the repo template is to make a template
  for repositories, this includes the CI"): its workflows, in the kinds above (within a repository, the
  pull-request, release and deploy workflows may call each other as local reusable workflows), proven by a
  self-test: a workflow in repo-template runs them against passing and failing fixture projects on every
  pull request.
- Each project gets its own copy of those workflows, taken from the template, plus its own build, deploy
  and seed commands (Shyden, 2026-12-07: "each project will get it's own copy, taken from the template"). The copy is the project's own from then on: nothing in it calls
  repo-template. A template fix reaches a project when its session copies it in through an ordinary pull
  request, after that project's full checks pass.
- repo-template releases the same way (a session's semver tag on `main`), under the same rulesets. Each pull request that copies the CI into a project names the template release it
  came from. When a template release changes the CI, the repo-template session tells every project's
  session which files changed and why, so each copies the fix in at once rather than drifting.

### Start over (Shyden, 2026-12-07)

Every project's existing CI is removed, not migrated: all 55 workflow files counted on 2026-12-07
(repo-template 6, ShyTalk 9, Yawelo Idle 13, shyden.co.uk 14, ShyDesk 6, playwright-devices 4,
steadyhand 3), the scripts and tests that exist only to support them, and CI git hooks. Each project then
gets its own copy of repo-template's CI and its own build, deploy and seed commands.

Seven of those workflows run on a schedule: ShyTalk `door-count-trigger`; Yawelo Idle `dependabot-daily`,
`dev-behind-develop`, `npm-audit-daily`; shyden.co.uk `access-expiry`, `dependabot-failures`,
`waiting-reports`. Each is listed with what it does; one still needed is rebuilt on the new base and
switched over with no gap; one no longer needed (`dev-behind-develop`, with `develop` gone) is removed and
recorded.

### Removed

`develop` and everything for two branches (the back-merge, develop-history, the pre-push merge of `main`,
the App that moved `main` and its bypass rulesets), the release cut, the DEV pass, our change-log scripts,
the pre-push checks, our `smoke.ts` runner and `smoke-checks.json` (Playwright `@smoke` tests replace
them), and tests that read documentation wording.

## Rollout

1. Build the CI in repo-template, proven by its self-test against its fixtures, replacing repo-template's
   old CI (it hosts nothing, so it cannot prove a real deploy).
2. Pilot: shyden.co.uk (live, D1), switched between its releases; the first real DEV, TEST and PROD
   deploys, delegation and Access are proven here.
3. Then one project at a time, each by its own session: Yawelo Idle, ShyDesk, ShyTalk (web), then
   playwright-devices (library kind), then steadyhand (extension kind). The mobile kind is built when
   ShyTalk's native app work starts.
4. Other projects stay frozen until their turn. Each switch is reversible (a revert restores the old
   workflows) until its first successful release on the new process; only then is `develop` deleted.

## Shyden's setup, per project (cannot be done by an agent)

- The NS records delegating `dev.<domain>` and `test.<domain>` to the non-prod account, and Cloudflare
  Access there on `dev.<domain>` and `*.dev.<domain>`, (for ShyDesk, with the Bypass policy on its widget and embed API
  paths), with CI's Access service token (or the front door,
  if the delegation measure fails).
- Each environment's scoped Cloudflare token.
- Running the repository setup (admin rights): the two rulesets (`main`, `hotfix/*`), squash-only merging with the pull request's
  title, auto-merge allowed, merged branches deleted, immutable releases on, the "Require lockfile"
  policy on, CodeQL default setup, secret scanning with push protection; then deleting `develop` once the project's first release on the new process has gone live.
- Dependabot secrets (only what Dependabot's pull requests need): the DEV Cloudflare token, CI's Access
  service token, SonarCloud's token, Codecov's upload token.
- A free Healthchecks.io account (email alerts), its free open-source plan applied for, and each check's
  ping address stored as a repository secret (the App cannot write secrets).
- Recording each Cloudflare token's and Access service token's expiry date as a repository variable.
- Confirming Dependabot alerts and security updates are on.
- Installing Codecov's GitHub App on each repository.
- For playwright-devices: the trusted publisher on npmjs.com. For steadyhand, at its turn: the Chrome Web
  Store account. For ShyTalk's app, when it starts: store API access.

## To measure before building

- That `dev.<domain>` and `test.<domain>` can be delegated to a child zone in the non-prod account on the
  free plan, with a preview on `<pr>.dev.<domain>` behind Access and unreachable on `workers.dev`; if not,
  the front-door fallback, measured the same way.
- Which products share a non-prod Cloudflare account, and each account's current D1 and Worker counts, to
  set each product's preview cap.
- That each project's site can take its settings at deploy time; list the changes per project.
- Codecov's and SonarCloud's app ids, so their checks can be pinned.
- D1 Time Travel's window on the free plan (7 or 30 days; the docs disagree).
- That a Worker's kept bundle deploys unchanged to TEST and PROD with `wrangler deploy --no-bundle`
  (static assets included).
- That a deploy job in a local reusable workflow, given `environment: test` or `prod`, can read that
  environment's secrets without `secrets: inherit` (zizmor's docs say, as of March 2026, environment secrets
  "do not interact correctly with reusable workflows unless the caller workflow uses `secrets: inherit`").
  If not, deploy jobs live in the entry workflow instead of a reusable one.
- That the "Require lockfile" policy can be set on a Free organization's repository and on a personal one
  (steadyhand); the announcement names repository administrators but not the plans each level needs.
- Measured 2026-12-07: Healthchecks.io checks across all projects number up to 19, against 20 free (100 on
  its free open-source plan); GitHub's release docs give release assets no expiry (2 GiB per file, 1000 per
  release).

## Global rules to rewrite on approval

The design replaces parts of Shyden's global rules (`~/.claude/CLAUDE.md`), rewritten on 2026-12-07 after
his approval: the release-process rule itself (rewritten on 2026-12-06 and now
redone by this design), the DEV pass rule (shyden-labs/repo-template#207's pattern; Cloudflare Access
replaces it), the docs-only CI fast path (every job now runs on every pull request), the per-repository
supply-chain test (the workflow checks above replace it), Dependabot's `target-branch: develop`, the pre-push
checks (now a pre-commit format and lint), the daily outcome check opening an issue (now Healthchecks.io
email), and every wording that still names `develop`.

## Calls made in writing this up (not decided with Shyden; correct any)

- A session tags each release once Shyden says, and starts each promotion.
- The tester bug label that holds a release is `blocking`.
- Preview addresses are `<pr>.dev.<domain>` (`<pr>-dev.<domain>` only under the front-door fallback).
- DEV main's database is seeded once and migrated on each deploy, like TEST's.
- The library and extension have no per-ticket DEV; their end-to-end tests run in the pull request.

## Left to the builder

The workflow file layout in repo-template, which Playwright tests each project tags `@smoke`, the seed-data format, the release-notes template, and the order of work inside each step,
provided every choice above holds and each new part is tested first.
