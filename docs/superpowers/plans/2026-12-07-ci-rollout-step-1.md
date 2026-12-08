# CI Rollout Step 1 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or
> superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for
> tracking.

**Goal:** Build the CI in repo-template, proven by its own self-test, for each project to copy, replacing
repo-template's existing CI, and switch repo-template to one `main` branch with its first release.

**Architecture:** repo-template holds the CI workflows (the pull-request, release and other entry workflows
call local reusable workflows inside the repository) and one TypeScript repository-setup script (Shyden,
2026-12-07: "the point of the repo template is to make a template for repositories, this includes the CI").
A self-test workflow runs each reusable workflow against a passing and a failing fixture project and asserts
both outcomes. Each other project later gets its own copy of these files at its rollout turn ("each project
will get it's own copy, taken from the template"); nothing calls repo-template across repositories. Deploy workflows (DEV
previews, TEST, PROD) are not in this step: they need a real hosted product and are built in the shyden.co.uk
pilot's own plan.

**Tech Stack:** GitHub Actions (reusable workflows), Node 26 / TypeScript / Vitest (setup script and fixtures),
`@actions/languageservice` (run by our `scripts/workflow-lint` script, bundled with esbuild), shellcheck, zizmor, `actions/dependency-review-action`, `amannn/action-semantic-pull-request`,
`dependabot/fetch-metadata`, Codecov (`codecov/codecov-action`, OIDC), SonarCloud
(`SonarSource/sonarqube-scan-action`), `actions/attest`, husky and lint-staged (no App token action: the
design keeps every App key out of CI).

**Spec:** `docs/superpowers/specs/2026-12-07-ci-and-environments-design.md` (merged d19f587; updated in this pull request through
review loops 3 to 7, each round and ruling recorded in the ledger,
`.superpowers/sdd/2026-12-07-ci-rollout-step-1/progress.md`). Ticket: shyden-labs/repo-template#292. Design and plan approved by Shyden on 2026-12-07.

## Global Constraints

- Every service free; every repository public.
- Every workflow locked in `.github/workflows/actions.lock` (`gh actions-lock`; rerun after any `uses:`
  change), naming each action by its exact version tag; actions in `.github/actions/` pinned to full commit
  SHAs with a `# vX.Y.Z` comment (design, Credentials; Shyden's choice, 2026-12-07). Entry workflows call
  reusable workflows by self-repository path (`$/.github/workflows/<name>.yml`, GitHub's recommended form; never `./`); no workflow calls another repository's.
- Every `actions/checkout` sets `persist-credentials: false` (zizmor's `artipacked` audit).
- Every job declares only the permissions it uses; a job holding a secret or write permission restores no
  cache; secrets passed explicitly, never `secrets: inherit`.
- Every required job runs on every pull request (no path filters, no skip-and-succeed); the only conditional
  job is Dependabot's auto-merge, which is not required.
- Tests written and seen failing before the code (Shyden's rule); a workflow's "test" is a self-test case
  that fails before the workflow exists and passes after.
- Pull request titles: Conventional Commits, ticket at the end as `(Refs #N)`, never straight after the type.
- Agents never type keys; everything marked **Shyden** is his step.

## Review Focus

1. **A failing check reported as success.** The self-test's assert jobs must read each called job's result and
   fail unless it matches the expected one; a skipped job counts as a failure. Pinned in Task 3.
2. **Dependabot's pull requests.** No normal secrets: Codecov uses its Dependabot-secret token there, and the
   auto-merge job must squash. Pinned in Tasks 3 and 6.
3. **A pull request title with a bare issue reference straight after the type** (`fix: #N …`). The title check
   must reject it. Pinned in Task 3.
4. **A forbidden or undetected licence arriving through a dependency.** Dependency review must fail. Pinned in
   Task 3 (fixture branch adds a GPL dependency; another adds one with no detectable licence).
5. **A Dependabot branch behind `main`.** A session's `gh pr update-branch` must bring it up to date and start
   its checks. Pinned in Task 6.

---

### Task 0: Shyden's setup for step 1

**Files:** none (account and repository settings). repo-template already has its App; no new repository.

- [ ] **Step 1 (Shyden):** install Codecov's GitHub App on repo-template; store `CODECOV_TOKEN` and
      `SONAR_TOKEN` as Dependabot secrets in repo-template.
- [ ] **Step 2 (Shyden):** create the free Healthchecks.io account (email alerts) and apply for its
      open-source plan (Business plan free for open-source projects, per its pricing page); create one daily
      check for repo-template and store its ping address as the repository secret `HEALTHCHECK_DAILY_URL`;
      record the expiry date of each token that has one as a repository variable `<TOKEN>_EXPIRES`. Neither
      token here has one: Codecov's repository upload token shows no expiry date on its settings page (measured
      2026-12-07; Codecov's token docs, https://docs.codecov.com/docs/codecov-tokens, say nothing on expiry;
      Shyden accepted the settings page as proof, 2026-12-08), and the `SONAR_TOKEN` made 2026-12-08 never
      expires (shyden-labs/repo-template#295).
- [ ] **Step 3 (verify):** `gh secret list -R shyden-labs/repo-template` lists `HEALTHCHECK_DAILY_URL`, and `gh secret list --app dependabot` lists `CODECOV_TOKEN` and
      `SONAR_TOKEN` (names only; values are never read).

### Task 1: Measure-first trials for step 1

**Files:** results recorded as comments on shyden-labs/repo-template#292.

- [ ] **Step 1:** SonarCloud's app id is 12526 (measured 2026-12-07 from its check run on this repository).
      Confirm Codecov's, 254 by GitHub's public record, from its first commit status here (Codecov posts
      statuses, not check runs: `gh api repos/shyden-labs/repo-template/commits/<sha>/statuses`), after Task 0
      installs it, and record it on shyden-labs/repo-template#292.
- [x] **Step 2:** Release assets do not expire (recorded 2026-12-07).
- [x] **Step 3:** Healthchecks count: up to 19 of 20 free; open-source plan gives 100 (recorded 2026-12-07).
- [x] **Step 4:** Replaced: releases are a session's tag on `main` (Shyden, 2026-12-07: "we shouldn't need a key
      to make a release. we can just tag a release from main"), so no release-please behaviour is measured.

### Task 2: The repository-setup script

**Files:**

- Create: `scripts/repo-setup.ts`, `tests/unit/repo-setup.test.ts`.
- Delete: `scripts/branch-rules-setup.ts` and its tests (replaced).
- Modify: README's script table and setup step, which name `branch-rules-setup.ts`, to name `repo-setup.ts`.

**Interfaces:**

- Produces: `desiredRulesets(input: { checks: RequiredCheck[] }): RulesetBody[]` (two: `main`, and
  `hotfix/*` without the deletion rule; `RulesetBody` is the body of GitHub's "create a repository ruleset"
  REST call);
  `type RequiredCheck = { context: string; integrationId: number }`;
  `auditRulesets(rulesets: RulesetBody[], input: { checks: RequiredCheck[] }): string[]` (empty when they match);
  `desiredSettings()` returning the repository settings below plus immutable releases on (GitHub's
  `PUT /repos/{owner}/{repo}/immutable-releases`, read back with its `GET`);
  `main(args: string[]): number` run as
  `node scripts/repo-setup.ts <owner/repo> --check <context>=<integrationId>...` by Shyden (admin).

- [ ] **Step 1: Write the failing tests**, one per rule of the design's rulesets: one targets `refs/heads/main`
      with every rule below, the other `refs/heads/hotfix/*` with every rule except `deletion`; `pull_request` with `allowed_merge_methods: ['squash']`;
      `required_status_checks` strict, each check carrying its `integration_id`; `deletion`;
      `non_fast_forward`; `required_signatures`; `bypass_actors: []`; `code_scanning` rule for CodeQL; and
      `auditRulesets` returning `'a required check counts from any app: build'` for a check with no
      `integration_id`. Repository settings: `allow_squash_merge: true`, `allow_merge_commit: false`,
      `allow_rebase_merge: false`, `squash_merge_commit_title: 'PR_TITLE'`, `allow_auto_merge: true`,
      `delete_branch_on_merge: true`, immutable releases enabled, and, since GitHub documents no API for the
      "Require lockfile" Actions policy (checked 2026-12-07), the script's closing line naming that Settings step.
- [ ] **Step 2: Run** `npm run test:unit -- tests/unit/repo-setup.test.ts`. Expected: FAIL (module not found).
- [ ] **Step 3: Implement** `desiredRulesets`, `auditRulesets`, `desiredSettings` and `main` in `scripts/repo-setup.ts`, carrying
      over the read-back and hidden-bypass refusal from `scripts/branch-rules-setup.ts`, then delete that file
      and its tests.
- [ ] **Step 4: Run** the tests. Expected: PASS; mutate one rule, see its test fail, restore.
- [ ] **Step 5: Commit** `feat: repository setup for the rulesets (Refs shyden-labs/repo-template#292)`.

### Task 3: Reusable pull-request checks and the self-test, replacing the old CI

**Files:**

- Create: `.github/workflows/checks.yml` (reusable), `.github/workflows/self-test.yml`,
  `.github/workflows/pull-request.yml` (repo-template's caller: `checks.yml` on itself, and `self-test.yml`),
  `tests/fixtures/ci/pass/` and `tests/fixtures/ci/fail-*/` (each a minimal Node package: `package.json` with
  `build`, `lint`, `typecheck`, `format:check`, `test:coverage` scripts; each `fail-*` breaks one of them).
- Delete (start over): every other file in `.github/workflows/`; `.githooks/`; the CI-only scripts and their
  tests (`changelog.ts`, `develop-history.ts`, `npm-audit.ts`, `pre-push.ts`, `prod-gate.ts`,
  `promote.ts`, `smoke*.ts`, `sonar-verdict.ts`, `scripts/dev-pass/`, `docs/dev-pass.md`,
  `tests/unit/fixtures/dev-pass-rsa-test-keys.json`, `types/playwright-dom.d.ts` (it serves only the smoke
  runner), `smoke-checks.json`,
  `release-checks.json`, `tests/fixtures/smoke-site/`, and these unit tests: every test of a deleted script (`changelog`,
  `develop-history`, `npm-audit`, `pre-push`, `prod-gate`, `promote`, `smoke*`, `sonar-verdict`,
  `dev-pass-*`), the tests that read workflow files (`ci-download-cache`, `deploy-*`, `install-script-approvals`,
  `no-push-workflows`, `supply-chain`, `workflow-honesty` with its helper; the workflow checks of Task 4 replace them),
  those that pin documentation wording (`readme-setup`, `release-cut-removed`, `release-process-doc`,
  `static-checks`), and `licences` with its helper (dependency review replaces it). Kept: `npm-ci` (with `scripts/npm-ci.ts`: it fails an install on any npm warning, Shyden's warnings rule,
  and npm has no such option, so no standard tool replaces it; projects copy it with the CI), `board-*`, `cli`,
  `file-story`, `tools`, `unit-refusal`, `warnings-fail`, `lint-config`, `issue-refs`, `repo-basics`,
  `story-form`, `dependabot-groups` and `source-text` (each enforces a standing rule or tests kept code).
  `branch-rules-setup`'s test goes in Task 2).
- Create: `codecov.yml` setting the design's gate: the patch status's target at 90% and the project status
  informational (reported, not gated), keys written from Codecov's documentation when the file is written,
  and its validity checked with Codecov's validate endpoint.
- Modify: README: each row and step naming a file deleted here is removed in the same pull request (Task 10
  writes the new setup steps).
- Modify: `package.json`: the `playwright` devDependency is removed (only the deleted smoke runner used it;
  repo-template hosts nothing, so it has no `@smoke` tests); `typecheck` drops `-p scripts/dev-pass`; `prepare` is removed (Task 10 adds husky's);
  a `build` script is added as `tsc --noEmit -p .` (repo-template's TypeScript runs by type stripping, so
  compiling it is its build).

**Interfaces:**

- Produces: `checks.yml` with `on: workflow_call` inputs `working-directory` (default `.`),
  `node-version-file` (default `package.json`); secrets
  `codecov-token` (optional, used only when `github.event.pull_request.user.login == 'dependabot[bot]'` (zizmor's `bot-conditions`: `github.actor` is spoofable)), `sonar-token` (required); inputs `codecov` and `sonar` (booleans, default `true`; the self-test passes
  `false`, so fixtures never upload to the real projects), `dependency-base-ref` and `dependency-head-ref` (default the pull request's;
  the self-test passes a fixture branch's two commits); jobs
  `sonarcloud` (`SonarSource/sonarqube-scan-action`, replacing the deleted `sonarcloud.yml`: inputs
  `sonar-organization` and `sonar-project-key`; it needs `verify` and takes its `coverage/lcov.info` as a
  workflow artifact for `sonar.javascript.lcov.reportPaths`, carrying over the old workflow's source, test and
  exclusion settings; the gate is SonarCloud's own required check, so no step of ours reads it), `verify` (`node scripts/npm-ci.ts`, then `npm run build`, `format:check`, `lint`, `typecheck`,
  `test:coverage`, each a step that fails the job, Codecov upload with `use_oidc` except for Dependabot),
  `dependency-review` (`fail-on-severity: low`, `deny-licenses: GPL-2.0-only, GPL-2.0-or-later, GPL-3.0-only,
  GPL-3.0-or-later, AGPL-3.0-only, AGPL-3.0-or-later, SSPL-1.0` plus the deprecated `GPL-2.0, GPL-2.0+,
  GPL-3.0, GPL-3.0+, AGPL-3.0`, which packages still declare: a block list, every other licence allowed,
  per Shyden),
  `pr-title` (`amannn/action-semantic-pull-request` with `subjectPattern` refusing a subject that starts with
  `#` and digits; the action reads the real pull request, so it takes no title input).
- Produces (harness): in `self-test.yml`, for each scenario a caller job using `$/.github/workflows/checks.yml`
  with `working-directory: tests/fixtures/ci/<scenario>` and an `assert-<scenario>` job with `if: always()`
  that fails unless `needs.<caller>.result == '<expected>'` (`success` for `pass`, `failure` for each
  `fail-*`). Each `fail-*` fixture is the `pass` fixture with exactly one thing broken, and `pass` must
  succeed in the same run, so a `fail-*` failure can come only from its own break.

- [ ] **Step 1: Write the failing self-test:** `self-test.yml` with scenarios `pass`, `fail-lint`,
      `fail-typecheck`, `fail-format`, `fail-unit`, `fail-licence` and `pass-licence-unknown` (`dependency-base-ref`/`dependency-head-ref` set to
      the two commits of fixture branches `fixtures/licence-gpl` and `fixtures/licence-unknown`, whose head adds
      a package declaring the deprecated `GPL-3.0` (the form npm packages commonly use) or one with no licence, so neither package enters `main`; both run with
      `working-directory: tests/fixtures/ci/pass`, so only the licence can fail them), with an empty `checks.yml`
      stub. The unknown scenario must PASS: an unknown licence is allowed (Shyden, 2026-12-07, "innocent until
      proven guilty"; it was `fail-licence-unknown` until then). Each fixture lives in `licence-cases/`, since
      the dependency graph skips manifests under `tests/fixtures/` (measured 2026-12-07).
- [ ] **Step 2: Push** to a draft pull request. Expected: every assert job FAILS by name. If
      shyden-labs/repo-template#290 (a fix to `scripts/dev-pass/door.ts`) is still open, it is closed unmerged with
      a comment that this task deletes the DEV pass, and shyden-labs/repo-template#241 closed as superseded;
      each project's own copy of the door keeps its fix until that project's turn.
- [ ] **Step 3: Implement** `checks.yml` as specified in Interfaces and add `pull-request.yml`; delete the old
      CI listed above in the same branch.
- [ ] **Step 4: Run** `npm run test:unit`, `npm run lint`, `npm run typecheck` locally. Expected: PASS with the
      kept tests listed above and `repo-setup`.
- [ ] **Step 5 (title, red then green, on real input):** title the draft pull request with a bare issue
      reference straight after `fix:`. Expected: `pr-title` FAILS by name. Retitle it correctly. Expected:
      `pr-title` PASSES.
- [ ] **Step 6: Push.** Expected: every assert job and every job of `pull-request.yml` PASSES; read each by
      name.
- [ ] **Step 7 (Shyden):** `develop`'s existing ruleset requires the old CI's checks (`build-and-test` among
      them), which this pull request deletes, so it could never merge. Shyden replaces those required checks
      with the new jobs (`verify`, `dependency-review`, `pr-title`, `sonarcloud` and each `assert-*`, pinned to
      GitHub Actions), each named exactly as the pull request's check runs report it (a called workflow's job
      reports as `<calling job> / <job>`, as the old `sonarcloud / sonarcloud` does); read the ruleset back. Then merge as `feat: reusable pull-request checks replace the old CI (Refs shyden-labs/repo-template#292)`.

### Task 4: Workflow linting

**Files:** Create `scripts/workflow-lint/` (the runner script and its unit tests), `.github/workflows/workflow-lint.yml`
(reusable), `.github/workflows/actions.lock`; call it from `pull-request.yml`; extend `self-test.yml`; add
`@actions/languageservice`, `yaml` and `esbuild` (MIT, ISC and MIT, measured with `npm view` 2026-12-07) as devDependencies and an npm script
`workflow-lint` that bundles the runner to `scripts/workflow-lint/dist/` (git-ignored, never committed) and
runs it; `vitest.config.ts` gains `server.deps.inline: [/@actions\//]` so the unit tests can load the
library (unprocessed, Vitest 5.1.2 hits the same import-attribute error as Node; processed, a test loading it
passed in 168 ms, measured 2026-12-07).

**Interfaces:**

- Produces: the runner script, run by `npm run workflow-lint -- <files>`, as an esbuild bundle
  (the library imports JSON without import attributes, which Node 26 refuses unbundled; measured 2026-12-07). For
  each workflow and action file it calls `validate` from `@actions/languageservice` with a `fileProvider` reading
  the repository (resolves `$/` and `./` reusable workflows) and an `actionsMetadataProvider` reading a remote
  action's `action.yml` (a failed read fails the run naming the action, never skips its inputs), failing on
  every diagnostic, warnings included; then it sends each bash or sh `run:`
  script, with every `${{ }}` replaced by a placeholder, to shellcheck, reporting file, job, step and the line in
  the file. Exit 1 on any finding, naming each.
- Produces: `workflow-lint.yml` (`workflow_call`, input `paths` default `.github/workflows .github/actions`;
  the self-test passes a fixture file instead): installs shellcheck's latest release (the runner image ships 0.9.0, and Dependabot cannot
  track a binary, so a pinned version would go stale against Shyden's take-new-versions rule): it reads the
  latest release from GitHub's API, downloads the Linux x86_64 archive, refuses it unless its SHA-256
  matches the `digest` GitHub's API publishes for that asset, and caches it under a key naming the version, runs the script on `paths`, runs zizmor on `paths`
  (`zizmorcore/zizmor-action` with `inputs` set to them, `advanced-security: false` and `annotations: true`,
  so a finding fails the job; its default never fails); a listed path that does not exist is left out, and
  the job fails if none exists; and it runs GitHub's lockfile check on the repository
  (`github/gh-actions-lock` `verify`, with `--fail-on-warning`).
- Known gap (measured): GitHub's checker does not flag `matrix.*` in a job with no matrix. Not measured: runner
  labels and path globs.

- [x] **Step 0 (unit, red first):** unit tests for the runner script, shellcheck's process and the network
      stood in by mocks (no unit test starts a process or connects out): an unknown key, an unknown context, a
      bad cron, an unknown `needs:` job, an undeclared input to a `$/` reusable workflow, an unknown input to a
      remote action, a remote action whose `action.yml` cannot be read (fails naming it), a composite action
      under `.github/actions/` with a bad `run:`, a shellcheck finding mapped to its line in the file, a clean workflow giving exit 0. Watch
      each fail, then write the script.
- [x] **Step 1: Write the failing self-test:** scenarios `lint-pass` and `lint-fail` (a fixture workflow,
      `tests/fixtures/ci/workflows-bad/bad.yml`, kept outside any `.github/` folder so neither CodeQL nor the
      repository's own lint treats it as a live workflow, with an unpinned action and an injectable
      `${{ github.event.pull_request.title }}` in `run:`, an unknown context and an unquoted `$VAR` in a `run:`),
      asserted as in Task 3.
- [x] **Step 2: Push** with a stub. Expected: the asserts FAIL by name.
- [x] **Step 3: Implement** `workflow-lint.yml` and call it from `pull-request.yml`; run `gh actions-lock` to
      lock every workflow, including `workflow-lint.yml` itself, and review the diff. The extension installs with
      `gh extension install github/gh-actions-lock`; if the laptop's `gh` router refuses that, Shyden installs
      it in his own terminal (an install, not an App action).
- [x] **Step 4: Push.** Expected: the asserts PASS and repo-template's own workflows lint clean; code scanning
      shows no alert from `tests/fixtures/`.
- [x] **Step 5 (lockfile, red then green, on real input):** push a commit that adds a `uses:` without
      relocking. Expected: the lockfile check FAILS by name. Run `gh actions-lock`, push. Expected: PASSES.
      Measured 2026-12-08 (scratch PR shyden-labs/repo-template#300, run 47894151580): with the "Require
      lockfile" policy on, GitHub refuses the run before any job starts, naming the action ("references actions
      not present in the lockfile: actions/setup-node@v7.1.0"), so the verify step never sees an unlocked
      `uses:`; it still checks that each locked pin verifies upstream. The relock on
      shyden-labs/repo-template#298 let its runs start and pass.
- [ ] **Step 6 (Shyden):** add `workflow-lint`'s job, named as the pull request reports it, to `develop`'s
      required checks (pinned to GitHub Actions) and read the ruleset back. Then merge as
      `feat: workflow linting (Refs shyden-labs/repo-template#292)`.

### Task 5: The build-once release asset

**Files:** Create `.github/workflows/build-release.yml` (reusable); extend `self-test.yml`. No release tool:
a release is a session's tag on `main` (design, Releases), and repo-template's own release is a tag with
nothing to build, so it has no release workflow of its own. Each web project's tag-triggered entry workflow,
which calls `build-release.yml` and deploys TEST, is built in the shyden.co.uk pilot.

**Interfaces:**

- Produces: `build-release.yml` (`workflow_call`, inputs `working-directory`, `node-version-file`,
  `build-command`, `artifact-path`; outputs `artifact-name`, `sha256`): checks out the calling ref (the tag,
  in an entry workflow), installs, runs the build, attests it (`actions/attest`; `attest-build-provenance` is
  now a wrapper on it, and its README says new workflows use `actions/attest`) and uploads it as a workflow
  artifact (no cache restore; `contents: read`, `id-token: write`, `attestations: write`).
- Changed 2026-12-08 (ledger): publishing the pre-release (`gh release create "$TAG" --verify-tag --prerelease
  --generate-notes <file> <file>.sha256`: draft, attach, publish, GitHub's order for immutable releases) needs
  `contents: write`, and GitHub checks every nested job's permissions against its caller's before a run starts,
  skipped jobs included; a publish job here would make the pull-request self-test grant write. So the
  publish job, with `gh attestation verify` on the file first, belongs to each web project's entry workflow
  (`push: tags: v*`), built and proven in the shyden.co.uk pilot.
- repo-template is a starter kit, not a product: its releases are not pre-releases, and it builds no release asset of its own; `build-release.yml` is proven by the self-test only.

- [x] **Step 1: Write the failing self-test:** a `build-release` scenario that builds
      `tests/fixtures/ci/pass` to a tarball (`npm pack`; a workflow artifact, so a pull request job creates
      no tag or release), then an assert job that
      runs `gh attestation verify --signer-workflow <repository>/.github/workflows/build-release.yml`
      on it and checks its SHA-256 matches. The release-asset upload is first proven by the shyden.co.uk
      pilot's first release (repo-template builds no release asset). The self-test job needs `id-token` and
      `attestations: write` on Dependabot's pull requests too; Task 6's permission reading confirms it, and a
      shortfall is raised on shyden-labs/repo-template#292.
- [x] **Step 2: Push** with stubs. Expected: the assert FAILS by name.
- [x] **Step 3: Implement** `build-release.yml`.
- [ ] **Step 4: Push.** Expected: the assert PASSES. Merge as `feat: attested release builds
      (Refs shyden-labs/repo-template#292)`.

### Task 6: Dependabot automation

**Files:** Create `.github/workflows/dependabot-automerge.yml` (reusable); call it from `pull-request.yml`; modify `.github/dependabot.yml` (drop `target-branch`; the `github-actions` updater lists
`directories: ["/", "/.github/actions/*"]`, since `/` alone reads only `.github/workflows` and a root
`action.yml` (GitHub's Dependabot options reference), which would leave the SHA pins in `.github/actions/`
never updated; add `cooldown: default-days: 7` to every updater, which
zizmor's default `dependabot-cooldown` audit requires and which leaves security updates unaffected).

**Interfaces:**

- Produces: `dependabot-automerge.yml` (`workflow_call`, runs only when `github.event.pull_request.user.login == 'dependabot[bot]'` (zizmor's `bot-conditions`: `github.actor` is spoofable),
  permissions `contents: write`, `pull-requests: write`): `dependabot/fetch-metadata`, then
  `gh pr merge --auto --squash` for `version-update:semver-patch` and `semver-minor`.
- [x] **Step 1 (red, measured on the live repository):** record an open Dependabot patch or minor pull request
      on repo-template that stays unmerged with every check green, and one behind its base that stays
      behind. (The design replaced tests that read workflow files with the workflow checks of Task 4, so the proof is
      the behaviour itself.)
- [x] **Step 2: Implement** the workflow and its call; zizmor clean (Task 4).
- [ ] **Step 3: Push.** Expected: every check PASSES. Merge as `feat: Dependabot automation (Refs shyden-labs/repo-template#292)`.
- [ ] **Step 4 (green, live):** after Task 8, a Dependabot patch or minor pull request auto-merges green, and
      one left behind `main` is brought up to date by a session (`gh pr update-branch`, as the App) and rechecked; run links recorded on
      shyden-labs/repo-template#292, with the token permissions
      Dependabot's pull request jobs actually received (read from the run log's "GITHUB_TOKEN Permissions"),
      and whether the auto-merge's push to `main` started any workflow run (the design expects none; read
      `gh run list --branch main --event push` for that commit).

### Task 7: Heartbeats and token expiry

**Files:** Create `.github/workflows/token-expiry.yml` (reusable), `.github/actions/heartbeat/action.yml`
(composite), `.github/workflows/daily.yml` (repo-template's caller: `schedule` once a day plus
`workflow_dispatch`, running `token-expiry.yml` with secret `HEALTHCHECK_DAILY_URL`); extend `self-test.yml`.

**Interfaces:**

- Produces: `heartbeat` composite action, input `ping-url` (secret), input `status` (`success` or `fail`):
  calls `<ping-url>` or `<ping-url>/fail`.
- Produces: `token-expiry.yml` (`workflow_call`, inputs `warn-days` default `30` and `variables` (JSON; the
  caller passes `${{ toJSON(vars) }}`, the self-test passes fixture dates), secret `ping-url`): reads every
  variable named `*_EXPIRES` (ISO date) from `variables`, fails naming each within `warn-days`, and pings
  the heartbeat with the outcome. A token with no expiry has no `*_EXPIRES` variable.

- [x] **Step 1: Write the failing self-test:** `expiry-ok` (a far date) expects success; `expiry-soon` (a date
      within 30 days, passed in `variables`) expects failure naming the variable.
- [x] **Step 2: Push** with stubs. Expected: FAIL by name.
- [x] **Step 3: Implement** both.
- [ ] **Step 4: Push.** Expected: PASS. After merging, dispatch `daily.yml` once and read its check as up on
      Healthchecks.io. Merge as `feat: heartbeats and token expiry (Refs shyden-labs/repo-template#292)`.

### Task 8: One `main`, and repo-template's first release

- [x] **Step 1 (Shyden):** `main`'s live ruleset (read 2026-12-07) requires a pull request, takes merge commits
      only, has no bypass, and requires `build-and-test`, `coverage`, `sonarcloud / sonarcloud` and `release-cut`,
      all deleted in Task 3. So first replace those required checks with the new jobs (as Task 3 Step 7 did for
      `develop`), then merge a pull request from `develop` into `main` with a merge commit, make
      `main` the default branch,
      confirm CodeQL default setup and secret scanning with push protection are on, and run
      `node scripts/repo-setup.ts shyden-labs/repo-template --check ...` with each required job of
      `pull-request.yml` and `self-test.yml` and Codecov's and SonarCloud's ids from Task 1.
      Done 2026-12-08 in one script: PR 308 from `release/2026-12-08-one-main` (cut at 42ca117) merged as
      26e1adc; rulesets `main` and `hotfix` written and read back, `develop`'s deleted.
- [x] **Step 2:** Add `shyden-labs/repo-template` to `~/.claude/one-main-repos.json`; retarget any open pull
      request to `main`. Done 2026-12-08 (PR 125 retargeted, after `release-from-a-cut.py` learned the list).
- [x] **Step 3:** A session creates repo-template's first release on `main`'s head, as the App:
      `gh release create v0.1.0 --target main --generate-notes` (a starter release is not a pre-release and
      has no asset, so immutable releases need no draft step). The major stays 0 until a full, stable release
      (Shyden 2026-12-08: "don't start the major at 1 until it's a full, stable release, start at 0").
- [x] **Step 4: Verify:** `gh release view v0.1.0` shows it; its tag is recorded on shyden-labs/repo-template#292
      as the release each project copies from.
- [ ] **Step 5:** Once that first release exists (the design's point for deleting `develop`), Shyden deletes
      `develop` and its old ruleset.

### Task 9: The merge hook for one `main`

Done 2026-12-07 (ledger): `~/.claude/hooks/merge-only-into-develop.py` allows `main` for repositories listed in
`~/.claude/one-main-repos.json`; 43/43.

### Task 10: The local hook and the docs

**Files:** Create `.husky/pre-commit` (`npx lint-staged`), `lint-staged` config in `package.json`; modify
`package.json` (`prepare: husky`), README (setup steps, and which files a project copies at its turn, per the design),
`.github/ISSUE_TEMPLATE/story.yml`'s done list ("merged
into `develop` and deployed to dev" becomes merged into `main`, its DEV preview verified first); `docs/release-process.md`, `docs/static-checks.md` and
`docs/sonarcloud.md` rewritten to the design's process, checks and SonarCloud job (each describes the old one).

- [x] **Step 1 (red):** on a scratch branch with no hook, commit one unformatted file. Expected: it is committed
      unformatted (`npx prettier --check` on it FAILS). Drop the scratch branch.
- [x] **Step 2:** Add the hook and config, then commit the same unformatted change. Expected: the hook formats
      it, and `npx prettier --check` on the committed file PASSES.
- [x] **Step 3: Run** `npm run test:unit`, `npm run lint`. Expected: PASS. Merge as
      `feat: pre-commit formatting and the new setup docs (Refs shyden-labs/repo-template#292)`.

### Task 11: Hand-off

- [ ] **Step 1:** Comment on shyden-labs/repo-template#292 with every result (Task 1 measurements, run links,
      the release tag and SHA); close it only when every acceptance criterion is proven.
- [ ] **Step 2:** Tell every session the release whose CI it copies at its turn, and tell shyden-co-uk-7d its pilot
      plan starts (DEV previews, TEST, PROD, the front door, Access, D1, Time Travel, `--no-bundle`, and the
      remaining measure-first trials).
