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
| shyden.co.uk | Web app on Cloudflare Pages today (moves to Workers at its turn, see Services), D1 migrations; live | Web app |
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
  for DEV and TEST (each product has its own, confirmed by every project's session on 2026-12-07; none is shared). A Worker's custom
  domain must be in the account that owns the domain; custom domains take no wildcards. The free
  certificate covers one subdomain level. Cloudflare has no OIDC for API tokens yet
  (cloudflare/workers-sdk#11434).
- Free plans by choice (free, not all open source: GitHub, Cloudflare, SonarCloud and Codecov are hosted
  services under their own terms; every tool CI runs is open source except CodeQL, whose command line is
  free for public repositories under GitHub's CodeQL terms while its queries are MIT): Cloudflare free (10 D1 databases and 100 Workers per account), SonarCloud free (its
  standard gate only; custom gates are Team/Enterprise), Codecov free for public repositories, GitHub
  Actions free for public repositories. No session plans, specifies or builds toward anything paid without
  Shyden's approval, asked with its cost (Shyden, 2026-12-07: "no session is allowed to plan a paid product
  without my approval"); his ruling on the paid items found (2026-12-07): approved are Yawelo Idle's Steam fee, the Sparked Host
  mailboxes, domain renewals, ShyTalk's Apple Developer Program and Google Play fees, steadyhand's Chrome Web
  Store fee and the two Oracle VMs; Cloudflare Workers Paid is not ("this should still be on the free
  plan"), so every project stays on the Workers Free plan.
- repo-template's rules bind every project. What a project has in place today is only an input, what must
  change at its turn, never a precedent for the template (Shyden, 2026-12-07: "regardless of what these
  projects have in place currently, they need to adhere to the rules set by the repo template. that's the
  point of it").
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
6. Integration tests (real processes and local servers, nothing outside the runner): the `integration`
   job, `npm run test:integration`. Visual baselines: a required check in the pinned Playwright image
   (shyden-labs/repo-template#333). End-to-end tests: web apps against the ticket's own DEV, sharded the way
   Playwright documents; the library and the extension in the pull request itself (Playwright loads the
   built extension in Chromium). Where each kind of test runs is Shyden's ruling on
   shyden-labs/repo-template#327 (2026-12-08), recorded in `docs/adopting.md`.
7. The workflow checks: GitHub's workflow checker, shellcheck, zizmor and the lockfile check (see Checking
   the CI itself).

Dependabot's pull requests run the same checks, with GitHub's Dependabot secrets holding only what a DEV
preview and the scans need.

### Environments (web apps)

| Environment | Address | Who reaches it | Data | Deployed by |
| --- | --- | --- | --- | --- |
| DEV, per ticket | `<ticket>-dev.<domain>` | Cloudflare Access (people); Access service tokens (CI) | Its own D1 database from schema and seed data, deleted with the preview | Every push to the ticket's branch; torn down on merge or close |
| DEV, main | `dev.<domain>` | Cloudflare Access | Persistent DEV database, seeded once, migrated each deploy | Every merge to `main` |
| TEST | `test.<domain>`, the public beta | Public, with its sign-up switch | Persistent, migrated by each candidate exactly as PROD will be; never copied from PROD | A release `vX.Y.Z` while it is a GitHub pre-release |
| PROD | The product's address | Public | Production | Promotion of that same release's build, after Shyden's approval |

How the non-prod addresses work (front doors, free; measured 2026-12-07):

- Handing `dev.` and `test.` to the non-prod account is not possible: Cloudflare's subdomain setup "is only
  available for Enterprise accounts" (its docs; Free, Pro and Business: no). So the production account,
  which owns the domain, keeps every address, and one small front-door Worker there forwards each non-prod
  address, server to server, to the non-prod account's Workers. ShyTalk runs this pattern today (its
  session measured `test.` 200, `dev.` gated, the non-prod origins refusing direct visits).
- Addresses: DEV main on `dev.<domain>`, each preview on `<ticket>-dev.<domain>` (the ticket number from
  the pull request title's `(Refs #N)`; a Dependabot pull request, which has no ticket, uses its own pull
  request number, which never equals a ticket's, since GitHub numbers issues and pull requests in one
  sequence; a second open pull request naming the same ticket gets no preview and fails naming the first,
  and a retitled one moves its preview at its next push while the sweep removes the old one), TEST on
  `test.<domain>`. The free certificate covers the domain and one level below it only
  (Cloudflare's Universal SSL docs), which `<ticket>-dev.<domain>` keeps to; `<ticket>.dev.<domain>` would
  need a paid certificate. The door takes `dev.` and `test.` as custom domains and the previews on the route
  `*-dev.<domain>/*` (a route hostname may begin with `*`, Cloudflare's routing docs), over a proxied
  wildcard DNS record; a hostname the door does not know gets a 404.
- Cloudflare Access sits in the production account on `*dev.<domain>` (a partial wildcard, which covers
  `dev.<domain>` and every `<ticket>-dev.<domain>`, per Access's docs), so people sign in and CI presents its
  Access service token before the door forwards anything. Each DEV Worker accepts a request only with a
  valid Access token for that application (Cloudflare's documented check at the origin, "validate the JWT"),
  so its `workers.dev` address, which the door forwards to and which Indonesia blocks for people anyway,
  answers nothing on its own. TEST is public, so its Worker needs no such check.
- The door works out each target from the address alone (`<ticket>-dev.<domain>` goes to the DEV Worker's
  Workers Preview `t<ticket>`, at `t<ticket>-<product>-dev.<subdomain>.workers.dev`), so opening or closing a preview changes nothing in the production account; a
  preview that does not exist answers 404. The door itself is deployed only through the `prod` environment,
  with Shyden's approval, like any production change.
- The PROD Worker sets `"workers_dev": false`; non-prod Workers keep `workers.dev` on as the door's target;
  every Worker sets `"preview_urls": false`, except the DEV Worker, which sets it true because each pull
  request's preview is a Cloudflare Workers Preview on `workers.dev` (the vendor's recommended path,
  adopted 2026-12-08; `docs/superpowers/specs/2026-12-08-v0.2.0-pull-request-side-design.md`).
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
  API accepts calls only from listed DEV origins (`dev.<domain>` and `*-dev.<domain>` of each product embedding it) with the
  DEV embed key. A bypassed request carries no Access token, so ShyDesk's DEV Worker exempts exactly those
  bypassed paths from its token check, and those paths alone, which then rely on the origin list and the
  embed key. Every other human-facing DEV page is behind Cloudflare Access. The DEV pass is retired.
- A smoke test runs after every deploy (each preview, DEV main, TEST, PROD); a failed one fails that
  deploy. Smoke tests are the project's Playwright tests tagged `@smoke`, run against the deployed address
  (the common post-deploy pattern), so there is one test runner, not a second home-grown one.
- Database changes use Wrangler's D1 migrations (`wrangler d1 migrations apply`). Before migrating TEST or
  PROD, the deploy saves a D1 Time Travel bookmark (Cloudflare's
  point-in-time recovery; 7 days on the free plan, per Cloudflare's docs);
  migrations run before the new build goes live (expand-and-contract), and a failed one is restored from
  that bookmark.
- One deploy at a time per environment (GitHub concurrency groups with `queue: max`, never cancelling a running or waiting deploy; shyden-labs/repo-template#389). The self-test's fixture environment, which deploys nothing real, queues per run instead, through the TEST-side workflows' `concurrency-group` input; PROD's group cannot be changed (shyden-labs/repo-template#473).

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
  token; provenance automatic, generally available since 2025-07-31) as a staged version (`npm stage
  publish`, the only action the trusted publisher allows), which goes public when Shyden approves it on npm
  with 2FA (his ruling 2026-12-10, following docs.npmjs.com/staged-publishing; no GitHub `prod` wait), from a
  job in the entry workflow itself, never a reusable one (npm matches the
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
`typecheck` and `test:coverage`, each failing on any finding. The full list, the deploy side's scripts
included, is the contract table in `docs/adopting.md` (shyden-labs/repo-template#314), which a test keeps in
step with the workflows. A project in another language, or a kind not
listed above, does not bend its build into npm scripts: its checks job is written into repo-template first,
with a passing and a failing fixture in the self-test, before that project's turn, as the mobile kind will
be. A package registry is published to with its trusted publishing where it offers one (npm does; another
registry's support is checked at its project's turn), from the entry workflow.

### Credentials

- OIDC wherever the provider supports it (npm trusted publishing; Google's store API, if measured to work).
- Cloudflare: one narrowly scoped API token per environment and account, created by Shyden, stored only in
  that GitHub environment, PROD's released only after his approval, rotated on a schedule; switch to OIDC
  when Cloudflare ships it. The front door and Access are Shyden's setup; CI never holds a production-account token
  outside `prod`.
- Cloudflare Access service tokens (CI's way through Access, two request headers) are long-lived and rotate
  on the same schedule. Access lives in the production account (the door's addresses are there), but CI's
  service token is allowed only by the DEV application's policy: it opens the DEV gate and can deploy or
  change nothing, so it sits in `dev` (and Dependabot's secrets) without being a production credential.
- No CI job holds the project's App key. Sessions act as the App from the laptop, as for all their GitHub
  work: they tag releases, bring Dependabot's pull requests up to date, and post the device sign-off
  status the PROD gate reads. The only keys in CI are the deploy keys in `dev`, `test` and `prod` and the
  analysis tokens.
- Codecov uploads with OIDC (`use_oidc`, no token), except on Dependabot's pull requests, where Codecov's
  docs require its upload token as a Dependabot secret. SonarCloud's token is the one long-lived analysis
  token, also copied to Dependabot secrets.
- Every download is cached and still takes newer versions, and every job uses the cache when one is
  there (Shyden, 2026-12-13, replacing "a job holding a secret or write permission restores nothing"), so each
  job holds only the access it needs. The one exception: a job that publishes a release, a package or a
  deploy restores nothing (zizmor's cache-poisoning audit), so a poisoned entry never ships.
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
  one passes (shyden.co.uk's `access-expiry` job does this today for one token). A token with no expiry
  (Codecov's repository upload token; a SonarCloud token made without one) has no variable
  (shyden-labs/repo-template#295).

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

## Services (reviewed 2026-12-07)

Shyden asked whether each service is still right or should switch to another free provider. Every project's
session listed what it uses, with evidence; each choice below was checked against the provider's own pricing
or terms page. This is the standard set every project conforms to at its turn.

| Need | Standard | Free terms (source) | Alternatives checked |
| --- | --- | --- | --- |
| Hosting, database, files, DNS, domains | Cloudflare Workers with static assets, D1, Durable Objects, R2, DNS, Registrar | Workers 100,000 requests a day; D1 10 databases, 5 GB (Cloudflare pricing pages); Workers Paid not approved | Vercel Hobby: "personal, non-commercial use" only (its terms); Deno Deploy free: "for personal use", 1M requests a month, no SQL database; Netlify: credit-based, no own SQL database; Supabase free: paused after a week idle |
| Sign-in gate for DEV and staff pages | Cloudflare Access | Free up to 50 users (Cloudflare Zero Trust pricing) | none free that sits in front of Workers |
| Spam check on forms | Cloudflare Turnstile | Free plan, up to 20 widgets (its plans page) | not needed |
| Visitor counts | Cloudflare Web Analytics, cookieless | Free | not needed |
| Product sign-in | Better Auth (open source, in the Worker); Google and Apple sign-in | Free (Apple's needs the approved Developer Program) | not needed |
| Sending email (codes, notices) | Sparked Host SMTP, the hosting plan already paid for (Shyden's choice, 2026-12-07, replacing an earlier pick of Oracle; ShyTalk moves off Oracle at its turn) | Sparked Host: no extra cost; measured 2026-12-07 in cPanel (reached through Sparked Host, over a VPN, since the home network resets port 2083): 100 emails an hour per hosting account, shared by every domain on it (the Advanced account holds shyden.co.uk and shytalk.app), and 10 mailboxes, 5 in use; the Starter account's figures (yaweloidle.com) are read at Yawelo Idle's turn | Oracle Cloud Email Delivery: free, 3,000 a month (Oracle's Always Free list); Cloudflare Email Sending free only to verified addresses (its changelog, 2026-11-24) |
| Mailboxes (support, tests) | Sparked Host (approved paid), through Sparked Host's panel | approved | Zoho Mail free: no IMAP, POP or forwarding, one domain; Cloudflare Email Routing: forward-only |
| Help desk | ShyDesk (Shyden Labs' own) | free | none needed |
| Phone push | Expo push service over Firebase Cloud Messaging (Android) and Apple's push | FCM "No-cost" (Firebase pricing); Expo push "no cost", 600 a second per project (Expo's push FAQ) | none: FCM is how Android phones with Google services receive push |
| Newsletter | Buttondown | free to 100 subscribers; beyond that needs Shyden's approval | not needed yet |
| Translation read-back | Google Cloud Translation (Shyden's rule); Azure Translator F0 as a second reader | Azure F0: 2 million characters a month (Azure pricing) | DeepL: its free API plan "can no longer be purchased" (DeepL support); a project using DeepL moves to a free reader at its turn unless Shyden approves a plan |
| CI, code scanning, releases | GitHub (Actions, CodeQL, Dependabot, releases, attestations) | free for public repositories | none needed |
| Code quality | SonarCloud | free for public projects | required by Shyden's Sonar rule |
| Patch coverage | Codecov | unlimited public uploads (its pricing page) | Coveralls free for open source |
| Missed-job alerts | Healthchecks.io | 20 checks free, 100 on its open-source plan; BSD-licensed | none better and free |
| Packages, stores | npm (trusted publishing); Chrome Web Store, App Store, Google Play | npm free; store fees approved | none |

What changes at a project's turn because of this list: shyden.co.uk moves from Cloudflare Pages to Workers
(the web kind is Workers; Pages' `pages.dev` is also blocked in Indonesia) and its shared dev sign-in Worker
is replaced by Access at each product's own door; ShyDesk's live address moves to a domain of Shyden Labs'
own (`support.shyden.co.uk`, Shyden's ruling of 2026-11-23) from the free `dpdns.org` name; ShyTalk sends
its email through Sparked Host instead of Oracle; and any value
baked into a build moves to deploy-time settings (ShyTalk 2, Yawelo Idle 1 plus its separate TEST build,
shyden.co.uk 4).

## Rollout

1. Build the CI in repo-template, proven by its self-test against its fixtures, replacing repo-template's
   old CI (it hosts nothing, so it cannot prove a real deploy).
2. Pilot: shyden.co.uk (live, D1), switched between its releases; the first real DEV, TEST and PROD
   deploys, the front door and Access are proven here, along with its move from Cloudflare Pages to Workers.
3. Then one project at a time, each by its own session: playwright-devices (library kind), then Yawelo
   Idle, ShyDesk, ShyTalk (web), then steadyhand (extension kind). Shyden moved playwright-devices first on
   2026-12-10, because its security release waits on the switch (shyden-labs/repo-template#318,
   shyden-labs/playwright-devices#137). The mobile kind is built when
   ShyTalk's native app work starts.
4. Other projects stay frozen until their turn. Each switch is reversible (a revert restores the old
   workflows) until its first successful release on the new process; only then is `develop` deleted.

## Shyden's setup, per project (cannot be done by an agent)

- The front door's DNS records and custom domains in the production account, and Cloudflare Access there
  on `*dev.<domain>` (for ShyDesk, with the Bypass policy on its widget and embed API paths), with CI's
  Access service token.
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

## Checked before building (2026-12-07)

Settled from primary sources or measured:

- `dev.` and `test.` cannot be handed to another account on the free plan (Cloudflare: subdomain setup is
  Enterprise-only), so front doors in the production account carry them (Environments above).
- D1 Time Travel keeps 7 days on the Workers Free plan and 30 on Paid (Cloudflare's Time Travel and limits
  pages agree), ample for the 24-hour soak.
- A kept Worker bundle deploys unchanged: built once with `wrangler deploy --dry-run --outdir`, packed with
  its static files, unpacked elsewhere and dry-run deployed with `--no-bundle` and TEST's own variables,
  the deployed script's SHA-256 matched the build's (Wrangler 4.171.0). The real upload is proven on the
  pilot, which needs a Cloudflare key.
- A deploy job in a reusable workflow reads its environment's secrets without `secrets: inherit`: GitHub's
  docs say to set `environment` on the job in the reusable workflow and have the caller pass the secret by
  name, "even if it only exists in the environment". (zizmor's March 2026 note predates this.)
- The "Require lockfile" policy is on Free, Pro and Team plans (GitHub's docs' version tag), set in a
  repository's Settings, Actions, Policies. GitHub documents no API for it (its Actions policies API knows
  only actor and event rules, checked 2026-12-07), so the setup script names that step for the operator.
- App ids for pinning checks: SonarCloud 12526 (read from its check run on this repository), Codecov 254
  (GitHub's public record for the `codecov` app; Codecov posts commit statuses, not check runs). Codecov's
  is confirmed by Task 1 once its app is installed here.
- Healthchecks.io checks across all projects number up to 19, against 20 free (100 on its free open-source
  plan); GitHub's release docs give release assets no expiry (2 GiB per file, 1000 per release).

Asked of each project's session (2026-12-07; all six answered, with evidence, read-only):

- Non-prod accounts: each product has its own (ShyTalk; "Yawelo Idle Non-Prod"; "ShyDesk Non-Prod";
  shyden.co.uk's "Shyden Labs Non-Prod"), none shared; but shyden.co.uk's dev sign-in Worker serves every
  product's dev door, which the design replaces with Access at each product's own door.
- Front doors already exist for ShyTalk and Yawelo Idle (in each production account, with a per-environment
  door secret); shyden.co.uk serves DEV from Cloudflare Pages behind its own middleware; ShyDesk's DEV is its
  `workers.dev` address with no door. Each moves to the design's door at its turn.
- D1 and Worker counts: ShyDesk measured (production 1 D1, 1 Worker; non-prod 1 D1, 2 Workers); the others
  could not be read from the laptop (no Cloudflare login for them), so each product's preview cap is read
  from its account by Shyden or a read-only CI step at its turn.
- Values baked into builds, to move to deploy time at each turn: ShyTalk 2 (`SITE_ORIGIN`,
  `SHYDESK_ORIGIN`); Yawelo Idle 1 (`MEDIA_ORIGIN`), plus TEST serving a separately built holding page;
  shyden.co.uk 4 (`PUBLIC_*` product addresses); ShyDesk none that differ by environment.

Still measured later, on real input: that an auto-merge switched on with the job's own token starts no
workflow (Task 6 Step 4 in repo-template), and the first real front door, Access and preview deploys (the
pilot).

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
- Preview addresses take the ticket number from the pull request title's `(Refs #N)` (Shyden asked for the ticket number; GitHub's docs give no branch-name standard to read it from).
- DEV main's database is seeded once and migrated on each deploy, like TEST's.
- The library and extension have no per-ticket DEV; their end-to-end tests run in the pull request.

## Left to the builder

The workflow file layout in repo-template, which Playwright tests each project tags `@smoke`, the seed-data format, the release-notes template, and the order of work inside each step,
provided every choice above holds and each new part is tested first.
