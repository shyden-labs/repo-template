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

Planned in full, in this file, before it starts, once Part A has landed and with steadyhand's session consulted (the spec leaves the Chrome Web Store test channel to its turn). The outline for estimating:

- `release-extension.yml`: `build-release.yml` zips the built extension, then TEST and PROD Chrome Web Store uploads of that same attested zip, each through the PROD gate (`release-gate.ts`, plus the soak and blocking-issue checks that shyden-labs/repo-template#319 adds). The credential sits in the `test` and `prod` environments.
- `pull-request.yml` gains an optional upload of the built extension as a workflow artifact (DEV: load unpacked).
- Self-test: an extension fixture, the upload dry-run (the Chrome Web Store API has no dry-run, so "dry-run" stops after the attestation verify and an API auth-free payload check; to confirm at planning time), each case red first.
