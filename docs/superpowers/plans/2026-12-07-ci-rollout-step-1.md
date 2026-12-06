# CI Rollout Step 1 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or
> superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for
> tracking.

**Goal:** Build the shared CI in a new public repository, `shyden-labs/ci`, proven by its own self-test, and
switch repo-template onto it, removing repo-template's existing CI.

**Architecture:** `shyden-labs/ci` holds versioned reusable workflows (`workflow_call`) and one TypeScript
repository-setup script. A self-test workflow in the same repository calls each reusable workflow against a
passing and a failing fixture project and asserts both outcomes. repo-template then keeps only thin caller
workflows pinned to a `shyden-labs/ci` commit SHA. Deploy workflows (DEV previews, TEST, PROD) are not in
this step: they need a real hosted product and are built in the shyden.co.uk pilot's own plan.

**Tech Stack:** GitHub Actions (reusable workflows), Node 26 / TypeScript / Vitest (setup script and fixtures),
release-please, actionlint, zizmor, `actions/dependency-review-action`, `amannn/action-semantic-pull-request`,
`dependabot/fetch-metadata`, Codecov (`codecov/codecov-action`, OIDC), husky and lint-staged.

**Spec:** `docs/superpowers/specs/2026-12-07-ci-and-environments-design.md` (merged d19f587). Ticket:
shyden-labs/repo-template#292.

## Global Constraints

- Every service free; every repository public.
- Third-party actions pinned to full commit SHAs with a `# vX.Y.Z` comment; callers pin `shyden-labs/ci` the
  same way.
- Every job declares only the permissions it uses; a job holding a secret or write permission restores no
  cache; secrets passed explicitly, never `secrets: inherit`.
- Every job runs on every pull request (no path filters, no skip-and-succeed).
- Tests written and seen failing before the code (Shyden's rule); a workflow's "test" is a self-test case
  that fails before the workflow exists and passes after.
- Pull request titles: Conventional Commits, ticket at the end as `(Refs #N)`, never straight after the type.
- Agents never type keys; everything marked **Shyden** is his step.

## Review Focus

1. **A failing check reported as success.** The self-test's assert jobs must read each called job's result and
   fail unless it matches the expected one; a skipped job counts as a failure. Pinned in Task 3.
2. **Dependabot's pull requests.** No normal secrets: Codecov uses its Dependabot-secret token there, and the
   auto-merge job must squash. Pinned in Tasks 3 and 6.
3. **A pull request title with the ticket straight after the type** (`fix: shyden-labs/repo-template#12 …`). The title check must reject
   it. Pinned in Task 3.
4. **A licence on the deny list arriving through a dependency.** Dependency review must fail. Pinned in Task 3
   (failing fixture adds a GPL dependency in its lockfile diff).
5. **A Dependabot branch behind `main`.** The update job must bring it up to date with the App token and start
   its checks. Pinned in Task 6.

---

### Task 0: Shyden's setup for step 1

**Files:** none (account and repository settings).

- [ ] **Step 1 (Shyden):** create the public repository `shyden-labs/ci` with an Apache-2.0 licence, default
      branch `main`.
- [ ] **Step 2 (Shyden):** create a GitHub App for `shyden-labs/ci` (contents and pull-request write, no
      bypass), install it on `shyden-labs/ci`, and store its key and client id in a `release` environment
      limited to `main` and `hotfix/*`. Do the same in repo-template with repo-template's existing App.
- [ ] **Step 3 (Shyden):** install Codecov's GitHub App on `shyden-labs/ci` and repo-template; store
      `CODECOV_TOKEN` and `SONAR_TOKEN` as Dependabot secrets in both.
- [ ] **Step 4 (Shyden):** create the free Healthchecks.io account (email alerts) and apply for its
      open-source plan.
- [ ] **Step 5 (verify):** `gh api repos/shyden-labs/ci -q .visibility` prints `public`; `gh api
      repos/shyden-labs/ci/environments -q '.environments[].name'` lists `release`.

### Task 1: Measure-first trials for step 1

**Files:** results recorded as a comment on shyden-labs/repo-template#292.

- [ ] **Step 1:** Read SonarCloud's and Codecov's app ids from their first check runs on a pull request
      (`gh api repos/<repo>/commits/<sha>/check-runs -q '.check_runs[]|[.name,.app.id]'`) and record both.
- [ ] **Step 2:** Confirm from GitHub's Releases documentation whether release assets expire; record the
      quote and link. If they can expire, raise it on shyden-labs/repo-template#292 before Task 5 relies on them.
- [ ] **Step 3:** Count the Healthchecks checks the design needs across all projects (preview sweep and token
      expiry per web project, plus each rebuilt scheduled job); record the count against 20.
- [ ] **Step 4:** In `shyden-labs/ci` itself (Task 5), record how release-please names tags with
      `include-component-in-tag: false` and whether its manifest update after a hotfix moves the next version
      on, using a throwaway `hotfix/v0.1.0` release in that repository before its first real release.

### Task 2: The repository-setup script

**Files:**
- Create: `shyden-labs/ci:scripts/repo-setup.ts`, `shyden-labs/ci:tests/repo-setup.test.ts`,
  `package.json`, `tsconfig.json`, `vitest.config.ts`, `eslint.config.js`, `.prettierrc.json`.

**Interfaces:**
- Produces: `desiredRuleset(input: { checks: RequiredCheck[] }): RulesetBody`;
  `type RequiredCheck = { context: string; integrationId: number }`;
  `auditRuleset(rules: Rule[], input: { checks: RequiredCheck[] }): string[]` (empty when it matches);
  `main(args: string[]): number` run as
  `node scripts/repo-setup.ts <owner/repo> --check <context>=<integrationId>...` by Shyden (admin).

- [ ] **Step 1: Write the failing tests** (`tests/repo-setup.test.ts`), one per rule of the design's ruleset:
      targets `refs/heads/main` and `refs/heads/hotfix/*`; `pull_request` with `allowed_merge_methods:
      ['squash']`; `required_status_checks` strict, each check carrying its `integration_id`; `deletion`;
      `non_fast_forward`; `required_signatures`; `bypass_actors: []`; `code_scanning` rule for CodeQL; and
      `auditRuleset` returning `'a required check counts from any app: build'` for a check with no
      `integration_id`. Repository settings: `allow_squash_merge: true`, `allow_merge_commit: false`,
      `allow_rebase_merge: false`, `squash_merge_commit_title: 'PR_TITLE'`, `allow_auto_merge: true`,
      `delete_branch_on_merge: true`.
- [ ] **Step 2: Run** `npx vitest run tests/repo-setup.test.ts`. Expected: FAIL (module not found).
- [ ] **Step 3: Implement** `desiredRuleset`, `auditRuleset` and `main` in `scripts/repo-setup.ts`, carrying
      over the read-back and hidden-bypass refusal from repo-template's `scripts/branch-rules-setup.ts`.
- [ ] **Step 4: Run** the tests. Expected: PASS; mutate one rule, see its test fail, restore.
- [ ] **Step 5: Commit** `feat: repository setup for the shared ruleset (Refs shyden-labs/repo-template#292)`.

### Task 3: Reusable pull-request checks, with the self-test harness

**Files:**
- Create: `.github/workflows/checks.yml` (reusable), `.github/workflows/self-test.yml`,
  `fixtures/pass/` and `fixtures/fail/` (each a minimal Node package: `package.json` with `build`, `lint`,
  `typecheck`, `format:check`, `test:unit` scripts; `fail/` breaks each in a separate scenario directory).

**Interfaces:**
- Produces: `checks.yml` with `on: workflow_call` inputs `working-directory` (default `.`),
  `node-version-file` (default `package.json`), `codecov` (boolean, default `true`); secret
  `codecov-token` (optional, used only when `github.actor == 'dependabot[bot]'`); jobs `verify` (install,
  build, format, lint, typecheck, unit with coverage, Codecov upload with `use_oidc` except for Dependabot),
  `dependency-review` (`fail-on-severity: low`, `deny-licenses: GPL-2.0-only, GPL-2.0-or-later, GPL-3.0-only,
  GPL-3.0-or-later, AGPL-3.0-only, AGPL-3.0-or-later, SSPL-1.0`, unknown licences refused),
  `pr-title` (`amannn/action-semantic-pull-request` plus a step refusing a title whose subject starts with
  `#<digits>`).
- Produces (harness): in `self-test.yml`, for each scenario a caller job using `./.github/workflows/checks.yml`
  and an `assert-<scenario>` job with `if: always()` that fails unless
  `needs.<caller>.result == '<expected>'` (`success` for `pass`, `failure` for each `fail/*`). Only the
  assert jobs are required checks.

- [ ] **Step 1: Write the failing self-test:** `self-test.yml` with scenarios `pass`, `fail-lint`,
      `fail-typecheck`, `fail-format`, `fail-unit`, `fail-title` (title `fix: shyden-labs/repo-template#12 broken`),
      `fail-licence` (fixture lockfile adds a GPL-3.0 package).
- [ ] **Step 2: Push the branch** with `self-test.yml` and an empty `checks.yml` stub; open a draft pull request.
      Expected: every assert job FAILS by name (the stub runs nothing).
- [ ] **Step 3: Implement** `checks.yml` as specified in Interfaces.
- [ ] **Step 4: Push.** Expected: every assert job PASSES; read each by name.
- [ ] **Step 5:** Merge as `feat: reusable pull-request checks (Refs shyden-labs/repo-template#292)` once every check is green.

### Task 4: Workflow linting

**Files:** Create `.github/workflows/workflow-lint.yml` (reusable); extend `self-test.yml`.

**Interfaces:**
- Produces: `workflow-lint.yml` (`workflow_call`, no inputs): runs actionlint and zizmor
  (`zizmorcore/zizmor-action`) over `.github/workflows`.

- [ ] **Step 1: Write the failing self-test:** scenarios `lint-pass` and `lint-fail` (a fixture workflow with an
      unpinned action and an injectable `${{ github.event.pull_request.title }}` in `run:`), asserted as in
      Task 3.
- [ ] **Step 2: Push** with a stub. Expected: the asserts FAIL by name.
- [ ] **Step 3: Implement** `workflow-lint.yml`.
- [ ] **Step 4: Push.** Expected: the asserts PASS. Merge as `feat: workflow linting (Refs shyden-labs/repo-template#292)`.

### Task 5: Releases and the build-once release asset

**Files:** Create `.github/workflows/release.yml` (reusable), `release-please-config.json`,
`.release-please-manifest.json`; extend `self-test.yml`.

**Interfaces:**
- Produces: `release.yml` (`workflow_call`, inputs `release-type` default `node`, `prerelease` boolean default
  `true`; secrets `app-client-id`, `app-private-key`; `environment: release`): mints the App token
  (`actions/create-github-app-token`), runs `googleapis/release-please-action` with
  `include-component-in-tag: false`, and outputs `release_created`, `tag_name`.
- Produces: `build-release.yml` (`workflow_call`, input `build-command`, input `artifact-path`): checks out the
  tag, runs the build, attests it (`actions/attest-build-provenance`), and uploads it as a release asset
  with its SHA-256 (no cache restore; `id-token`, `attestations` and `contents: write` permissions).

- [ ] **Step 1: Write the failing self-test:** a `build-release` scenario that builds `fixtures/pass` to a
      tarball, then an assert job that runs `gh attestation verify` on the uploaded asset against
      `shyden-labs/ci` and checks its SHA-256 matches; run against a throwaway pre-release tag
      `v0.0.0-selftest` created and deleted by the job.
- [ ] **Step 2: Push** with stubs. Expected: the assert FAILS by name.
- [ ] **Step 3: Implement** `release.yml` and `build-release.yml`.
- [ ] **Step 4: Push.** Expected: the assert PASSES. Merge as `feat: releases and attested release builds (Refs
      shyden-labs/repo-template#292)`. Then run Task 1 Step 4 in this repository.

### Task 6: Dependabot automation

**Files:** Create `.github/workflows/dependabot-automerge.yml` and `.github/workflows/dependabot-update.yml`
(reusable); `.github/dependabot.yml` for `shyden-labs/ci` itself.

**Interfaces:**
- Produces: `dependabot-automerge.yml` (`workflow_call`, runs only when `github.actor == 'dependabot[bot]'`,
  permissions `contents: write`, `pull-requests: write`): `dependabot/fetch-metadata`, then
  `gh pr merge --auto --squash` for `version-update:semver-patch` and `semver-minor`.
- Produces: `dependabot-update.yml` (`workflow_call`, secrets `app-client-id`, `app-private-key`,
  `environment: release`): lists open Dependabot pull requests whose base moved and calls the "update a
  pull request branch" API with the App token. It checks out nothing.

- [ ] **Step 1: Write the failing tests:** zizmor clean on both files (Task 4 runs it); a self-test assert
      that `dependabot-update.yml` declares no `actions/checkout` and no `pull_request_target`; a self-test
      assert that `dependabot-automerge.yml`'s merge command contains `--squash`.
- [ ] **Step 2: Push** with stubs. Expected: FAIL by name.
- [ ] **Step 3: Implement** both workflows.
- [ ] **Step 4: Push.** Expected: PASS. Then prove the live path on `shyden-labs/ci`'s own first Dependabot
      pull request: it auto-merges green, and one left behind `main` is brought up to date and rechecked.
      Record the run links on shyden-labs/repo-template#292. Merge as `feat: Dependabot automation (Refs shyden-labs/repo-template#292)`.

### Task 7: Heartbeats and token expiry

**Files:** Create `.github/workflows/token-expiry.yml` (reusable), `.github/actions/heartbeat/action.yml`
(composite); extend `self-test.yml`.

**Interfaces:**
- Produces: `heartbeat` composite action, input `ping-url` (secret), input `status` (`success` or `fail`):
  calls `<ping-url>` or `<ping-url>/fail`.
- Produces: `token-expiry.yml` (`workflow_call`, input `warn-days` default `30`, secret `ping-url`): reads every
  repository variable named `*_EXPIRES` (ISO date) from `vars`, fails naming each within `warn-days`, and pings
  the heartbeat with the outcome.

- [ ] **Step 1: Write the failing self-test:** `expiry-ok` (a far date) expects success; `expiry-soon` (a date
      within 30 days, passed as an input override) expects failure naming the variable.
- [ ] **Step 2: Push** with stubs. Expected: FAIL by name.
- [ ] **Step 3: Implement** both.
- [ ] **Step 4: Push.** Expected: PASS. Merge as `feat: heartbeats and token expiry (Refs shyden-labs/repo-template#292)`.

### Task 8: First release of `shyden-labs/ci`

- [ ] **Step 1:** Shyden runs `node scripts/repo-setup.ts shyden-labs/ci --check self-test=15368 ...` (each
      assert job and Codecov's and SonarCloud's ids from Task 1).
- [ ] **Step 2:** Merge release-please's release pull request when every check is green.
- [ ] **Step 3: Verify:** `gh release view v1.0.0 -R shyden-labs/ci` shows the release; its tag's SHA is
      recorded on shyden-labs/repo-template#292 for callers to pin.

### Task 9: The merge hook for one `main`

**Files:** Modify `~/.claude/hooks/merge-only-into-develop.py` and its test (edit on a copy, then copy over).

**Interfaces:**
- Produces: the hook allows a merge into `main` for repositories listed in `~/.claude/one-main-repos.json`
  (an array of `owner/repo`) and keeps today's behaviour for every other repository.

- [ ] **Step 1: Write the failing tests:** a merge into `main` of `shyden-labs/repo-template` passes once it is
      listed; one into `main` of an unlisted repository is still refused; one into `develop` of an unlisted
      repository still passes.
- [ ] **Step 2: Run** the hook's tests. Expected: FAIL.
- [ ] **Step 3: Implement** on a copy; run the tests; copy it over.
- [ ] **Step 4: Run** the tests on the live hook. Expected: PASS.

### Task 10: repo-template starts over on the shared CI

**Files:**
- Delete: every file in `.github/workflows/`; `.githooks/`; the CI-only scripts and their tests
  (`branch-rules-setup.ts`, `changelog.ts`, `develop-history.ts`, `npm-audit.ts`, `npm-ci.ts`, `pre-push.ts`,
  `prod-gate.ts`, `promote.ts`, `smoke*.ts`, `sonar-verdict.ts`, `scripts/dev-pass/`, `smoke-checks.json`,
  `release-checks.json`, `tests/fixtures/smoke-site/`, and each `tests/unit/*` test that only reads those or
  workflow or documentation text).
- Create: `.github/workflows/pull-request.yml` (calls `checks.yml` and `workflow-lint.yml` at the pinned SHA),
  `.github/workflows/release.yml` (calls `release.yml` on push to `main`),
  `.github/workflows/dependabot.yml` (calls both Dependabot workflows), `.husky/pre-commit`
  (`npx lint-staged`), `lint-staged` config in `package.json`.
- Modify: `.github/dependabot.yml` (drop `target-branch`), `package.json` (`prepare: husky`), README (setup
  steps per the design), `CLAUDE.md` of repo-template where it names `develop`.

- [ ] **Step 1: Prove the callers fail red first:** delete the old CI and add the callers in one commit, plus a
      second commit with one unformatted line in `scripts/tools.ts`; push as a draft pull request. Expected:
      `verify` FAILS by name on the format step. Revert that commit.
- [ ] **Step 2: Run** `npm run test:unit`, `npm run lint`, `npm run typecheck` locally. Expected: PASS with the
      remaining tests (board scripts, file-story, tools, cli).
- [ ] **Step 3: Push.** Expected: every job of `pull-request.yml` passes, read by name; zizmor clean.
- [ ] **Step 4 (Shyden):** fast-forward `main` to `develop`'s head (`git push origin develop:main`, a
      fast-forward, measured first with `git merge-base --is-ancestor origin/main origin/develop`), make `main`
      the default branch, run `repo-setup.ts` for repo-template, retarget the open pull request to `main`.
- [ ] **Step 5:** Add `shyden-labs/repo-template` to `~/.claude/one-main-repos.json`; merge the pull request
      into `main` as `feat: repo-template runs on shyden-labs/ci (Refs shyden-labs/repo-template#292)`.
- [ ] **Step 6:** Once a first release of repo-template's starter has gone through (or, as it hosts nothing,
      once `main` has run green for a week), Shyden deletes `develop`.

### Task 11: Hand-off

- [ ] **Step 1:** Comment on shyden-labs/repo-template#292 with every result (Task 1 measurements, run links, `shyden-labs/ci`'s tag
      and SHA); close it only when every acceptance criterion is proven.
- [ ] **Step 2:** Tell every session the tag and SHA to adopt at its turn, and tell shyden-co-uk-7d its
      pilot plan starts (DEV previews, TEST, PROD, delegation, Access, D1, Time Travel, `--no-bundle`, and the
      remaining measure-first trials).
