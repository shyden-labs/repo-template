# Library and extension kinds Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give the template a library release workflow (npm trusted publishing of a staged version behind the gate, which Shyden approves on npm with 2FA) now, for playwright-devices. Add the browser-extension workflows after it, for steadyhand (shyden-labs/repo-template#318).

**Architecture:** A gate script (`scripts/release-gate.ts`) holds the gate's logic and is unit-tested with a stand-in GitHub API. It reads the tag commit's required checks from `main`'s rules and the device sign-off status. A tag-triggered entry workflow, `release-library.yml`, calls `build-release.yml` (the attested `npm pack`), runs the gate, then stages that same tarball with `npm stage publish` from a job inside the entry file itself, because npm matches the registered workflow filename. Nothing is public until Shyden approves the staged version on npm with 2FA (Shyden, 2026-12-10: npm's 2FA approval only, no GitHub `prod` wait; npm's documented practice, docs.npmjs.com/staged-publishing). The self-test calls the entry workflow through `workflow_call` with `dry-run: true`, once on a commit that passes the gate and once on one that fails it.

**Tech Stack:** GitHub Actions, Node 26 with `--experimental-strip-types` scripts (as `scripts/*.ts` today), Vitest unit tests, npm CLI trusted publishing (OIDC).

**Spec:** `docs/superpowers/specs/2026-12-07-ci-and-environments-design.md`, "The other kinds" and Releases step 5.

## Global Constraints

- Publish uses npm trusted publishing: OIDC, no token, provenance automatic. The publish job lives in the entry workflow itself, never a reusable one (spec: npm/documentation#1755).
- Publish only after the gate finds every check green AND Shyden's device sign-off posted on the tag's commit by the project's App (`release / device-sign-off`, `SIGNOFF_CONTEXT` in `scripts/device-signoff.ts`), and then only as a staged version (`npm stage publish`; trusted publisher allows stage publish only, direct `npm publish` off), made public by Shyden's 2FA approval on npm (npm CLI 11.15.0 or later, Node 22.14.0 or later).
- The tarball published is the one `build-release.yml` built and attested. It is verified with `gh attestation verify` before publishing, never rebuilt.
- A skipped, neutral or missing required check is not green.
- Actions are named by exact version tag. Run `gh actions-lock` after any `uses:` change (Shyden runs it if the App cannot). `workflow-lint`, shellcheck and zizmor must pass.
- Every new self-test case and unit test is seen red first. Unit tests reach no network and start no process (the `gh` call is injected).
- Hands-On: each red unit test's production code is Shyden's to type, sized by `~/.claude/hands-on-progress.md`.

## Review Focus

1. A tag on a commit that is not on `main` (a stray branch tag). Expected: the gate fails, naming the commit as not on `main`, except for a `hotfix/*` branch commit (the spec's hotfix path). Task 2's test `refuses a commit not on main or a hotfix branch` covers it.
2. A required check that ran twice on the commit, red then green on a re-run. Expected: the newest run per check name counts. Task 2's test `takes the newest run of each check` covers it.
3. A sign-off posted by a person or by a different App. Expected: the gate fails, naming the poster. Task 2's test `refuses a sign-off from anyone but the named App` covers it.
4. The package version in `package.json` differs from the tag (`v0.4.0` tag, `0.3.9` package). Expected: the publish fails before npm, naming both. Task 3's self-test case `library-version-mismatch` covers it.
5. A re-run of the release workflow after a successful publish. Expected: npm refuses the duplicate version, and the job fails naming npm's error. No check is added: npm itself guarantees this, and the value test says no guard of ours is needed.

---

## Part A: library kind (playwright-devices; P0)

### Task 0: Measure first (no code)

**Files:** none; results go in a comment on shyden-labs/repo-template#318.

- [ ] **Step 1: Trial T1, does a disabled workflow stay callable? (measured by Task 3, not a separate trial).** A separate trial would need two extra `gh actions-lock` runs by Shyden (the App cannot run it), so Task 3's own self-test measures it. Once Task 3 merges, Shyden runs `repo-setup.ts --kind starter`, which disables `release-library.yml` in repo-template so its own tags never stage a package. The next pull request's `assert-library-*` jobs show whether a disabled workflow is still callable through `uses:`.
  - Still callable (all `assert-library-*` green): done; copies carry no repository guard.
  - Not callable: re-enable it (`gh workflow enable`), remove the disable from `repo-setup.ts`, and give the gate job a first step that fails with "repo-template stages no package" when `github.repository == 'shyden-labs/repo-template'`. That is a loud red run on a template tag, never a skip. Ticket and fix that before Part A's release.
- [x] **Step 2: Trial T2, npm (done 2026-12-10).** docs.npmjs.com/trusted-publishers and /staged-publishing: trusted publishing needs npm 11.5.1+, staged publishing 11.15.0+, Node 22.14.0+, `id-token: write` in both caller and called workflows; registration names the caller's filename and an optional environment; provenance is automatic for a public repo and package; `package.json` `repository.url` must match the repository exactly. Measured on npm 11.20.0: `npm stage publish <tgz> --dry-run` needs no login and stages that exact tarball (npm's shasum equals the file's SHA-1). The job uses the npm bundled with the pinned Node (26.13.1 ships 11.20.0, nodejs.org/dist/index.json): the template forbids both `npm install` outside `scripts/npm-ci.ts` and `npx` in workflows (shyden-labs/repo-template#248), so no other npm is fetched.
- [ ] **Step 3: The fixture sign-off.** Pick the pinned pass commit `PASS_SHA` = `main`'s head after the docs PR shyden-labs/repo-template#336 merges (`git rev-parse origin/main > .superpowers/sdd/318/pass-sha`). Shyden's App posts the fixture sign-off on it once, from the laptop: `gh api -X POST repos/shyden-labs/repo-template/statuses/$(cat .superpowers/sdd/318/pass-sha) -f state=success -f context='self-test / fixture-sign-off' -f description='Fixture for the library gate self-test; not a device sign-off'`. Read it back: the newest status under that context is `success` and its creator login ends `[bot]`.
- [ ] **Step 4: Record `PASS_SHA`'s required checks.** List `main`'s required check names (`gh api repos/shyden-labs/repo-template/rules/branches/main --jq '[.[]|select(.type=="required_status_checks")|.parameters.required_status_checks[].context]'`) and confirm each has a newest check run with conclusion `success` on `PASS_SHA`. Record the list. It is the self-test's `required-checks` input (Task 3).
- [ ] **Step 5: Comment the four results on shyden-labs/repo-template#318.**

### Task 1: The library fixture

**Files:**
- Create: `tests/fixtures/ci/library/package.json`, `tests/fixtures/ci/library/index.js`, `tests/fixtures/ci/library-version-mismatch/package.json`, `tests/fixtures/ci/library-version-mismatch/index.js`

- [ ] **Step 1:** `library/package.json`: `"name": "@shyden-labs/ci-fixture-library"`, `"version": "0.0.0"`, no `private`, `"files": ["index.js"]`, `"license": "Apache-2.0"`, `"repository": {"type": "git", "url": "git+https://github.com/shyden-labs/repo-template.git"}` (npm provenance checks `repository.url` against the publishing repository). `index.js`: `export default 'fixture';`.
- [ ] **Step 2:** `library-version-mismatch/`: the same with `"version": "0.0.1"`. The self-test passes it the tag `v0.0.0`.
- [ ] **Step 3:** Run `npm pack --dry-run` in each folder. Expected: one file, `index.js`, plus `package.json`. Folded into Task 3's commit.

### Task 2: The gate script

**Files:**
- Create: `scripts/release-gate.ts`, `tests/unit/release-gate.test.ts`

**Interfaces:**
- Consumes: `SIGNOFF_CONTEXT` from `scripts/device-signoff.ts`; `runIfEntry` from `scripts/cli.ts`; `toolPath` from `scripts/tools.ts`.
- Produces:
  - `export interface GateInput { repo: string; sha: string; signoffContext: string; signoffApp: string; requiredChecks?: readonly string[] }`
  - `export type GhApi = (path: string) => unknown` (parsed JSON of `gh api <path>`, paginated where the path lists)
  - `export function releaseGate(input: GateInput, api: GhApi): string[]`: returns the failures, one line each; empty means the gate passes.
  - `export function main(args: string[], say?: (line: string) => void): number`: CLI `node scripts/release-gate.ts <owner/repo> <sha> --signoff-context <ctx> --signoff-app <login> [--required-checks <a,b,...>]`. It prints each failure as `::error title=release gate::<line>` and returns 1 when there are any. Otherwise it prints `release gate: passed on <sha12>` and returns 0.

Rules the tests pin:
- On `main` or a hotfix branch: `GET repos/{repo}/compare/main...{sha}` with `status` `behind` or `identical` passes. Otherwise check `GET repos/{repo}/commits/{sha}/branches-where-head` for a branch named `hotfix/v*`. If neither holds, the failure is `<sha12> is not on main or a hotfix/* branch`.
- Required checks, read where they ran (measured 2026-12-10: a squash merge makes a new commit, so main's commit 5346bba carries only CodeQL's two runs, while all 23 required checks passed on its pull request's head 88aae88): the commit's pull request is the one in `GET repos/{repo}/commits/{sha}/pulls` with `merged_at` set and `merge_commit_sha === sha`. None gives `<sha12> came from no merged pull request`. The names are `requiredChecks` when given (an empty list is a failure, `no required checks named`), otherwise the contexts of `GET repos/{repo}/rules/branches/main` rules of type `required_status_checks`. On the pull request's head SHA, each name passes if either the newest check run of that name (`GET .../check-runs?per_page=100`, newest by `completed_at`, then `id`) has conclusion `success`, or, when no check run has that name, the newest commit status of that context (`GET .../statuses`, newest first) is `success`. `codecov/patch` and `SonarCloud Code Analysis` are statuses. Missing gives `<name>: never ran on <head12>`; anything else gives `<name>: <conclusion or state>`.
- Sign-off: take the first status under `signoffContext` in `GET repos/{repo}/commits/{sha}/statuses` (newest first). Missing gives `no <ctx> status on <sha12>`; not `success` gives `<ctx> reads <state>`; `creator.login !== signoffApp` gives `<ctx> was posted by <login>, not <app>`.

- [ ] **Step 1: Write the failing tests** in `tests/unit/release-gate.test.ts`, one test per case, each feeding a stand-in `api` built from a path-to-JSON map:
  - `passes a commit on main with every required check green and the App's sign-off` (expects `[]`)
  - `refuses a commit not on main or a hotfix branch`
  - `accepts a commit at the head of a hotfix/v* branch`
  - `names a commit that came from no merged pull request`
  - `reads required checks on the merged pull request's head, not the commit`
  - `names a required check that never ran`
  - `accepts a required check that is a commit status` (`codecov/patch` success as a status)
  - `names a skipped required check` (conclusion `skipped` gives `ci / checks: skipped`)
  - `takes the newest run of each check` (failure then success gives `[]`; success then failure gives the failure)
  - `reads required checks from main's rules when none are named`
  - `refuses an empty required-checks list`
  - `names a missing sign-off`, `names a sign-off that is not success`, `refuses a sign-off from anyone but the named App`
  - `reports every failure, not only the first` (two failures give two lines)
  - `main` CLI: `rejects bad arguments with the usage line`, `prints each failure as an error annotation and returns 1`, `prints the pass line and returns 0`
- [ ] **Step 2: Run** `npm run test:unit -- release-gate` (alone, its own Bash call). Expected: FAIL, the module is not found.
- [ ] **Step 3: Write `scripts/release-gate.ts`.** The production code is Hands-On: hand Shyden each red test's piece at his level. The real `GhApi` runs `gh api --paginate --slurp <path>` through `toolPath('gh')` (without `--slurp`, gh prints one JSON document per page for object responses) and merges the pages: concatenate arrays, and for check runs concatenate each page's `check_runs`.
- [ ] **Step 4: Run** the same command. Expected: PASS. Then `npm run lint`, `npm run typecheck`, `npm run format:check`.
- [ ] **Step 5: Mutate once** (rule: mutation while writing): flip `!== signoffApp` to `===`, then drop the newest-first sort. Each mutation must turn a named test red. Restore.
- [ ] **Step 6: Commit** `feat: the release gate script (Refs shyden-labs/repo-template#318)`.

### Task 3: `release-library.yml` and its self-test

**Files:**
- Create: `.github/workflows/release-library.yml`
- Modify: `.github/workflows/self-test.yml` (four jobs), `.github/workflows/actions.lock`, `scripts/repo-setup.ts` (only if T1 said disable), `tests/unit/repo-setup.test.ts` (same)

**Interfaces:**
- Consumes: `build-release.yml` (`working-directory`, `build-command: npm pack`, `artifact-path`; outputs `artifact-name`, `sha256`); `scripts/release-gate.ts` CLI.
- Produces: `release-library.yml` with
  - `on.push.tags: ['v*']` and `on.workflow_call.inputs`: `dry-run` (boolean, default false), `sha` (string, default empty), `tag` (string, default empty). `workflow_call` defaults cannot read the `github` context, so steps use `inputs.sha || github.sha` and `inputs.tag || github.ref_name`, `working-directory` (default `.`), `signoff-context` (default `release / device-sign-off`), `required-checks` (string, default empty, meaning read `main`'s rules).
  - The project's App login comes from the repository variable `RELEASE_APP_LOGIN` (for example `playwright-devices-agent[bot]`). The self-test passes `signoff-app` as an input instead; a caller input wins over the variable.
  - Jobs:
    1. `gate` (contents: read, checks: read, statuses: read): checkout the running ref (not `sha`: the self-test's `PASS_SHA` predates `scripts/release-gate.ts`), set up Node from `docker/node/Dockerfile`, run the gate CLI against `inputs.sha || github.sha`.
    2. `build` (`needs: gate`): `uses: $/.github/workflows/build-release.yml`.
    3. `stage` (`needs: [gate, build]`, no environment, permissions `contents: read`, `id-token: write`, `attestations: read`): download the artifact; `gh attestation verify <tgz> --repo $GITHUB_REPOSITORY --signer-workflow $GITHUB_REPOSITORY/.github/workflows/build-release.yml`; check that the tarball's `package/package.json` version equals `tag` without its `v` (else `::error::tag <tag> but package version <x>` and exit 1); then `npm stage publish <tgz>` plus `--dry-run` when `dry-run` is true, and print the stage id with the line `Approve on npmjs.com > Staged Packages, with 2FA`.

- [ ] **Step 1: Write the self-test cases first** in `self-test.yml`. Each calls `release-library.yml` with `dry-run: true`, and an `assert-*` job reads `needs.<job>.result` the way `assert-build-release` does:
  - `library-pass`: `sha` = `PASS_SHA` (Task 0), `tag: v0.0.0`, `working-directory: tests/fixtures/ci/library`, `signoff-context: self-test / fixture-sign-off`, `signoff-app: repo-template-agent[bot]`, `required-checks:` the Task 0 list. `assert-library-pass` expects `success`, and the stage log line `+ @shyden-labs/ci-fixture-library@0.0.0 (staged)` from npm's dry-run.
  - `library-gate-fail`: the same but `sha: ${{ github.event.pull_request.head.sha }}` (no fixture sign-off there). `assert-library-gate-fail` expects `failure`, with the gate job failed and stage never run.
  - `library-version-mismatch`: `PASS_SHA`, `working-directory: tests/fixtures/ci/library-version-mismatch`, `tag: v0.0.0`. `assert-library-version-mismatch` expects `failure` with the stage job failed at the version step.
- [ ] **Step 2: Red on CI.** Commit the self-test jobs and fixtures alone, with `release-library.yml` holding only its `on:` block and one job that does `exit 1`, so the lint and parse checks still compile. Push to the PR as a draft. Read each `assert-library-*` failing by name. Commit `test: library release self-test cases, red (Refs shyden-labs/repo-template#318)`.
- [ ] **Step 3: Write `release-library.yml`** per the Interfaces above. Workflow YAML is Hands-On only where his level covers it (level 1 to 2: the publish step's version check, given exactly). The rest is mine. Then `gh actions-lock`, and the T1 outcome (disable in `repo-setup.ts` with its unit test red first, or the repository guard step).
- [ ] **Step 4: Green on CI.** Push. Every `assert-library-*` passes, every other required check stays green, and the workflow lint passes.
- [ ] **Step 5:** Shyden adds `self-test / assert-library-pass`, `self-test / assert-library-gate-fail` and `self-test / assert-library-version-mismatch` to `main`'s required checks (his terminal; the App cannot). Read the ruleset back.
- [ ] **Step 6: Commit** `feat: the library release workflow (Refs shyden-labs/repo-template#318)`.

### Task 4: Adoption guide and release

**Files:**
- Modify: `docs/adopting.md` (a "Library kind" row and step: copy `release-library.yml`, `scripts/release-gate.ts`, `scripts/device-signoff.ts`; set `RELEASE_APP_LOGIN`; Shyden registers the trusted publisher on npmjs.com: workflow filename `release-library.yml`, no environment, allowed actions stage publish only; and sets the package to "Require two-factor authentication and disallow tokens"), `docs/release-process.md` (the library path, one paragraph)

- [ ] **Step 1:** Write both, then run the unit suite (docs text is pinned by tests).
- [ ] **Step 2:** Squash-merge the PR when every required check is green on its head.
- [ ] **Step 3:** Tell Shyden that Part A has landed. The release tag that playwright-devices copies (`v0.2.0` or the next free minor) is his call: ask. Then message playwright-devices-9d and steadyhand-54.

## Part B: browser-extension kind (steadyhand; after Part A)

Planned 2026-12-14, with steadyhand's session consulted the same day (steadyhand-32). Built only after
shyden-labs/repo-template#319 lands, because it reuses `deploy-test.yml`, `promote-prod.yml` and their gate.

**Goal:** A tag on an extension project builds one reproducible, attested zip, publishes it to the TEST
Chrome Web Store item, and after the PROD gate (checks, device sign-off, 24 h soak, Shyden's `prod` approval)
publishes the same zip to the PROD item, with a rollback through the store's own API.

**Architecture:** No new deploy workflows. The store is a deploy command: `scripts/chrome-web-store.ts`
(upload, publish, status, rollback against the Chrome Web Store API V2, unit-tested with an injected
`fetch`) is what `deploy-test.yml` and `promote-prod.yml` run as `deploy-command`, `smoke-command` and a new
`rollback-command`. An extension has no data, so the bookmark, migrate and restore commands become optional
in both. A tag-triggered `release-extension.yml` ties it together, as `release-library.yml` does for a
library.

**Spec:** `docs/superpowers/specs/2026-12-07-ci-and-environments-design.md`, "The other kinds" (browser
extension) and Releases steps 4 and 5.

### Decisions this part rests on (researched, not asked)

- **TEST channel: a second Chrome Web Store item, Unlisted.** Google documents a separate item for a testing
  programme alongside the published one, and Unlisted visibility for link-only installs
  (developer.chrome.com/docs/webstore/cws-dashboard-distribution). TEST is public by the spec, so Unlisted,
  not Private. One developer account holds both items (steadyhand-32, 2026-12-14).
- **API V2 only.** V1, with its `trustedTesters` publish target, was supported until 2026-10-15
  (developer.chrome.com/blog/cws-api-v2). V2 methods used: `media.upload`, `publishers.items.publish`,
  `publishers.items.fetchStatus`, `publishers.items.rollback`, scope
  `https://www.googleapis.com/auth/chromewebstore` (developer.chrome.com/docs/webstore/api/reference/rest).
- **Rollback is the store's**, not a re-upload: the store refuses a version not higher than the live one,
  so `promote-prod.yml`'s redeploy of the previous build cannot work for an extension.
- **Smoke is the store's status.** A submission waits on review, so the smoke after a publish is
  `fetchStatus`: the submitted or published revision carries the tag's version and is not rejected. Review
  time counts toward the soak (spec).
- **Verified uploads** (steadyhand's spec 12.2 and ShydenMcM/steadyhand#245): the zip is signed with the
  project's key in the `test` and `prod` environments only (ShydenMcM required reviewer), and both items
  have the public key registered. Each signing key lives in its environment, never at repo level.
- **The pinned zip** (ShydenMcM/steadyhand#245 AC3): the attested zip is attached to the GitHub pre-release, so a user
  who wants no automatic update can load that exact build.
- **Out of scope, not ours to raise:** the Chrome Web Store registration fee (paid; ShydenMcM/steadyhand#245 asks
  Shyden at its turn) and publishing to Edge Add-ons (undecided; Shyden's call at steadyhand's turn). Edge
  users install from the Chrome Web Store meanwhile.

### Global Constraints (Part B)

- Every constraint of Part A above applies (exact-version actions, `gh actions-lock`, red first, unit tests
  reach no network and start no process, zizmor, shellcheck, `workflow-lint`).
- Store access is a service account reached by Workload Identity Federation (B0, shyden-labs/repo-template#318
  comment 7685869249): no refresh token or key file. Its identifiers, the publisher ID, item ID and the CRX
  signing key sit in the `test` and `prod` environments, never as repo secrets; the self-test uses none.
- The zip published is the one `build-release.yml` built and attested, checked with `gh attestation verify`
  and its SHA-256, never rebuilt. The PROD item gets the same bytes as the TEST item.
- The zip is reproducible: two builds of one commit are byte-identical.
- A deploying job restores no cache (zizmor cache-poisoning audit), as in `deploy-test.yml`.

### Review Focus (Part B)

1. The tag's version differs from `manifest.json`'s `version` (`v0.4.0` tag, `0.3.9` manifest). Expected:
   the release fails before any store call, naming both. Task B4 case `extension-version-mismatch`.
2. The store rejects the TEST submission during the soak. Expected: the TEST smoke fails naming the
   rejection, so the TEST deployment is not successful and the PROD gate refuses it. Task B1 test
   `status fails on a rejected revision, naming its version and state and pointing to the dashboard` (the
   API gives no rejection reason, B0).
3. A submission is still in review when the next upload comes. Expected: the upload fails naming the pending
   revision's version; no automatic cancel. Task B1 test `upload refuses while a revision is in review`.
4. A rollback with no earlier published revision (the first release). Expected: the rollback fails naming
   that there is nothing to roll back to, and the job says the PROD item is left as the store holds it. Task
   B1 tests `rollback with no published revision fails, naming it` and `a refused rollback names Google's
   error` (the store, not the script, knows whether an earlier version exists).
5. An expired or revoked store credential. Expected: the job fails at the first store call naming Google's
   error, before any upload. Task B1 test `a refused token fails at the first call, before any upload`.

---

### Task B0: Measure first (no code)

- [x] **Step 1:** Read the V2 reference pages for `media.upload`, `publish` (`publishType`), `fetchStatus`,
  `rollback` (its request body: how the target revision is named) and verified uploads (the signing format
  and where the key is registered). Write each endpoint, body and response field the script uses, with its
  URL, into a ticket comment on shyden-labs/repo-template#318. Task B1's tests take their values from it.
- [x] **Step 2:** Confirm whether V2 accepts a service account (no refresh token to expire) for a
  developer account; record it. The standard path wins; ask Shyden only if the docs leave a real choice.
- [x] **Step 3:** Message steadyhand's session with the result (its spec names the signing step).

### Task B1: `scripts/chrome-web-store.ts`

**Files:**
- Create: `scripts/chrome-web-store.ts`
- Test: `tests/unit/chrome-web-store.test.ts`

**Interfaces:**
- Produces: CLI `node scripts/chrome-web-store.ts <upload|status|rollback> --item <id> [--version <x.y.z>]
  [--new-version <x.y.z> --reason <text>] [--dry-run]`; reads `CWS_PUBLISHER_ID`, `CWS_ACCESS_TOKEN` (the
  short-lived token google-github-actions/auth mints by WIF, B0) and `BUILD` (a `.zip`, or a signed `.crx`
  sent with the raw upload headers when verified uploads are on). `upload` uploads `BUILD` and publishes it
  (`DEFAULT_PUBLISH`, `blockOnWarnings: true`); `status` is the smoke; `rollback` sends the required `newVersion` and
  `rollbackReason` and leaves `targetCrxVersion` unset, which the reference says defaults to the last published
  version (fetchStatus does not name an earlier one; assumed until measured with `validateOnly`). Exported for tests:
  `run(argv: string[], env: Record<string, string>, fetchFn: typeof fetch): Promise<number>`; every failure
  is one `::error title=chrome-web-store::...` line and exit 1.

- [x] **Step 1: Write the failing tests** (values from B0's comment):
  - `upload sends BUILD to the item's upload URL with the bearer token`
  - `upload then publishes, with the publishType B0 records`
  - `upload refuses a zip whose manifest version differs from --version, naming both` (no fetch made)
  - `upload refuses while a revision is in review` (fetchStatus says in review: names its version)
  - `a refused token fails at the first call, before any upload`
  - `status passes when the submitted or published revision has --version and is not rejected`
  - `status fails on a rejected revision, naming its version and state and pointing to the dashboard`
  - `rollback calls the item's rollback method` and `rollback with no published revision fails, naming it`
    (no rollback call), and `a refused rollback names Google's error`
  - `rollback without --new-version or --reason fails naming the flag` (no fetch made)
  - `upload of a .crx sends the raw upload headers and reads the manifest after the CRX3 header`
  - `--dry-run checks the zip and manifest and makes no request`
  - `a missing credential fails naming the variable` (one test per variable)
- [x] **Step 2:** Run `npm run test:unit -- chrome-web-store`; expected: each fails by name (module missing).
- [x] **Step 3:** Implement `run`. Read `manifest.json` from the zip with Node's built-in `zlib` (no new
  dependency); the HTTP calls go through `fetchFn` only. (Hands-On: this is the handed-over code.)
- [x] **Step 4:** Run the unit suite; expected: all pass, coverage gate holds. Mutate each refusal once
  (version check, in-review check, rejected status) and see its test fail, then restore.
- [x] **Step 5:** Commit `feat: a Chrome Web Store client for the extension kind (Refs shyden-labs/repo-template#318)`.

### Task B2: no-data deploys and a rollback command

**Files:**
- Modify: `.github/workflows/deploy-test.yml`, `.github/workflows/promote-prod.yml` (bookmark, migrate,
  restore become `default: ''`, meaning none: no bookmark step runs, migrate is skipped; `promote-prod.yml`
  gains `rollback-command`, `default: ''` meaning today's redeploy of the previous build, otherwise run in
  its place with `ROLLBACK_TO` set to the target tag)
- Modify: `.github/workflows/self-test.yml` (cases below)

- [x] **Step 1: Write the failing self-test cases:** `deploy-test-no-data` (no data commands; expected
  `success deployed=true restored=`) and `promote-rollback-command` (failing smoke, `rollback-command`
  writes a marker the assert reads; expected the marker present and the redeploy not run). Extend
  `assert-deploy-test` and `assert-promote-prod`.
- [x] **Step 2:** Push to the PR; read both cases failing by name (the inputs do not exist yet).
- [x] **Step 3:** Make the inputs optional and add `rollback-command`. Existing callers keep their
  behaviour; the existing cases stay green.
- [x] **Step 4:** Push; both asserts green. Mutation on CI once: drop the `rollback-command` branch on a
  scratch PR, see `promote-rollback-command` red, close it.
- [x] **Step 5:** Update `docs/release-process.md` for the optional inputs; commit.

### Task B3: the extension fixture and a reproducible zip

**Files:**
- Create: `tests/fixtures/ci/extension/` (`package.json`, `manifest.json` MV3 with `version` `0.1.0`, one
  service worker file, `build.ts` writing `dist/` then the zip with fixed timestamps and sorted entries)
- Modify: `.github/workflows/self-test.yml` (`extension-reproducible`: `build-release.yml` on the fixture
  twice; the assert compares the two SHA-256 outputs)

- [x] **Step 1:** Add the case and assert with the fixture's `build.ts` writing an unsorted, timestamped
  zip (the stub); push and read `extension-reproducible` red, naming both digests.
- [x] **Step 2:** Make `build.ts` reproducible (sorted entries, fixed mtime, `zip -X -D`, `TZ=UTC`). Give
  `build-release.yml`'s upload `overwrite: true`: it names the artifact by the build's SHA-256, so the second of
  two identical builds in one run is otherwise refused as a duplicate name. The second build `needs` the first,
  so the overwrite comes after the first build's attest job has read its artifact.
- [x] **Step 3:** Push; green. Commit.

### Task B4: `release-extension.yml`

**Corrected 2026-12-17 (repo-template-6e):** one tag run cannot reach PROD. `promote-prod.yml`'s gate needs
24 hours on TEST, so a single tag run would always stop at the gate. As the web kind does (`release-web.yml`
for the tag and TEST, then `promote-web.yml` started by hand), B4 is two workflows. `release-extension.yml`
covers the tag: gate, zip, version check, pre-release, then `deploy-test.yml` to the TEST item. A
`workflow_dispatch` `promote-extension.yml` covers PROD: `promote-prod.yml` with the PROD item, the same zip
and `rollback-command`, then the release marked latest. The self-test cases below cover the first; the second
gets a dry-run case of its own.

**Files:**
- Create: `.github/workflows/release-extension.yml` (on `push: tags: ['v*']` and `workflow_call` with
  `dry-run`, `sha`, `tag`, `working-directory`, like `release-library.yml`). Jobs: `build-release.yml`
  (zip) → a version check (tag against `manifest.json`) → the pre-release with the zip attached (skipped in
  dry-run) → `sign` in `test` (verified upload signature) → `deploy-test.yml` with `deploy-command`
  `node scripts/chrome-web-store.ts upload --item "$CWS_ITEM_ID" --version …`, `smoke-command` `… status …`
  → `promote-prod.yml` with the PROD item, the same zip, `rollback-command` `… rollback …`. In dry-run every
  store call takes `--dry-run`, and the jobs that need store credentials use the self-test fixture
  environments, which hold none.
- Modify: `.github/workflows/self-test.yml` and `scripts/chrome-web-store.ts` (`status --dry-run`).

**Corrected again 2026-12-17 (repo-template-6e):** the self-test cannot call `release-extension.yml`. Its
pre-release publish needs `contents: write`, which no pull-request run is given (Shyden's ruling 2026-12-14);
`release-web.yml` is never called by the self-test for the same reason. The first red cases, which called a
stub entry workflow (run 50032690495), were started again rather than patched. The self-test runs the entry
workflows' pieces instead: `extension-test-pass` and `extension-test-version-mismatch` call `deploy-test.yml`
on the stand-in extension's zip with the store script as deploy and smoke commands, `--dry-run`; a promote
case follows once the rollback's `--new-version` rule is designed, red before `promote-extension.yml`.

**Rollback rule designed 2026-12-18 (repo-template-6e), from Google's reference
(developer.chrome.com/docs/webstore/api/reference/rest/v2/publishers.items/rollback):** `rollback` takes
`--to <x.y.z>` (sent as `targetCrxVersion`, so the build rolled back to is named, never left to the store's
"last published" default) and `--reason`; `--new-version` is gone. The script reads the live version and
republishes one above it, as the reference's own example does ("1.1 ... could be 1.1.1"): a part added when
the live version has fewer than four, else the fourth raised; a fourth already at 65535 (the manifest's
largest integer) fails naming it. The project's `rollback-command` is then `chrome-web-store.ts rollback
--item "$CWS_ITEM_ID" --to "${ROLLBACK_TO#v}" --reason "PROD smoke failed"`. Unit tests red then green
locally; a one-character mutant of the limit check was caught.

- [x] **Step 1 (first attempt, dropped):** both cases against a stub `release-extension.yml`; red on run
  50032690495, then found uncallable from a pull request.
- [x] **Step 1:** Unit tests for `status --dry-run` red locally; `extension-test-pass` and
  `extension-test-version-mismatch` pushed and read by name on run 50073662213: pass red at its Smoke step,
  which had no dry run yet; mismatch failing at Deploy, naming 0.1.0 and 0.0.0.
- [ ] **Step 2:** Add `status --dry-run`; push; `assert-extension-test` green. Then `release-extension.yml`, its
  shape pinned red first in `tests/unit/release-workflows.test.ts` as `release-web.yml`'s is: tag-only
  (`push: tags: ['v*']`), `permissions: {}`, jobs `gate` (the entry gate, skipped in a template repository),
  `build` (`build-release.yml`, `npm run release:build`, `release/extension.zip`), `publish` (the one
  `contents: write` job; `release-publish.ts` with the zip), `test` (`deploy-test.yml`, environment `test`,
  no data commands, `deploy-command: npm run deploy:release -- test`, `smoke-command: npm run test:smoke --
  test`). The project's scripts run `chrome-web-store.ts upload|status --item "$CWS_ITEM_ID" --version
  "${GITHUB_REF_NAME#v}"`, so the upload's own manifest check is the version check, before any store call.
  Two pieces are still to design, each red first:
  - **Store credentials (Shyden's ruling 2026-12-17: separate extension workflows):** keyless Workload
    Identity Federation needs the deploy job to hold `id-token: write`, and a reusable workflow's job can use
    only what its caller grants, so sharing `deploy-test.yml`/`promote-prod.yml` would make every web deploy
    grant it unused (GitHub's least-privilege hardening guide). Instead `deploy-test-extension.yml` and
    `promote-extension-prod.yml` carry the shared steps (build from the artifact or release, SHA-256,
    attestation) plus `google-github-actions/auth@v3.0.0` (Google's own action), which mints
    `CWS_ACCESS_TOKEN` with the `https://www.googleapis.com/auth/chromewebstore` scope from the environment's
    `GCP_WORKLOAD_IDENTITY_PROVIDER` and `GCP_SERVICE_ACCOUNT` variables (skipped when the provider is empty,
    as in the self-test); `CWS_PUBLISHER_ID`/`CWS_ITEM_ID` come from the environment's variables. Google's
    docs (developer.chrome.com/docs/webstore/service-accounts) confirm API v2 takes a service account added
    under the dashboard's Account section (one per publisher) and warn that key files are a risk. A new
    `uses:`, so the session runs `gh actions-lock` (Shyden's global permission, 2026-12-17). The self-test cases move from `deploy-test.yml` to these.
  - **Verified uploads:** the zip is signed into a CRX with the environment's key before the upload, with
    Chrome's own packer (`google-chrome --pack-extension=<root> --pack-extension-key=<key>`, the method
    developer.chrome.com/docs/webstore/update gives, "Sign your extension updates"), and uploaded with the
    `X-Goog-Upload-Protocol: raw` and `X-Goog-Upload-File-Name: <name>.crx` headers the same page names.
    **Proof (Shyden's ruling 2026-12-17):** a throwaway test key, which signs nothing real, is a secret of the
    fixture environment `self-test-fixture-test`; only its public half is committed, and the self-test checks
    the signed CRX3 carries it.
- [ ] **Step 3:** The promote case, red, then `promote-extension.yml` (`promote-prod.yml` with the PROD item,
  the same zip and `rollback-command`, then the release marked latest).
- [x] **Step 4:** Mutation: no scratch PR needed. Run 50073662213 ran the cases against the code without
  `status`'s dry-run branch, and `extension-test-pass` was red at its Smoke step ("CWS_PUBLISHER_ID is not
  set"), so the case is proven to fail when the branch is missing.

### Task B5: DEV, the zip on every pull request

**Files:**
- Create: `.github/workflows/extension-dev.yml`, a reusable workflow that a project's own `pull-request.yml`
  calls: it builds the zip and uploads it as the `extension-dev` artifact for loading unpacked, with its
  SHA-256 as an output. (`pull-request.yml` is copied, not called, so it can take no input, and the
  template's checks have no end-to-end job; a project's own end-to-end job downloads the artifact.)
- Modify: `.github/workflows/self-test.yml` (`assert-extension-dev`: the workflow succeeded, the artifact
  holds `extension.zip`, its SHA-256 matches the build's output, and it holds `manifest.json`)

- [x] **Step 1:** Case red first, then the input; green; commit. Red read by name on run 49207673339
  ("extension-dev.yml ended failure, expected success"); workflow a9a6b4f, locked in 7e8652f; green on
  run 49210175696, whose only change from the run before is `extension-dev / build` and
  `assert-extension-dev` turning green (all 22 asserts green).

### Task B6: adoption guide, merge, tell

- [ ] **Step 1:** `docs/adopting.md`: an "Extension kind" row and step (copy `release-extension.yml` and
  `scripts/chrome-web-store.ts`; Shyden creates the two items, registers the signing key on both, and puts
  the store credentials and item IDs in `test` and `prod`); `docs/release-process.md`: the extension path,
  one paragraph. Run the unit suite (docs text is pinned).
- [ ] **Step 2:** Squash-merge when every required check ran and passed on the head.
- [ ] **Step 3:** Tell Shyden Part B landed (the release tag is his call), then message steadyhand's
  session, and close shyden-labs/repo-template#318 by hand once each AC is measured.

**Estimate:** the ticket's 8 points (guessed) cover Parts A and B; re-score Part B from Part A's measured time when it starts.
