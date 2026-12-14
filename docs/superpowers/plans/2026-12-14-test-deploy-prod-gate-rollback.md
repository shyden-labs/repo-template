# TEST deploy, PROD gate and rollback Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The rest of shyden-labs/repo-template#319: `deploy-test.yml` and `promote-prod.yml` as `workflow_call` workflows (TEST deploy, PROD gate, PROD deploy, rollback), with the gate CLI's `--prod` mode, each proven by the self-test with a passing fixture that passes and failing ones that fail by name.

**Architecture:** A project's tag-triggered entry workflow calls `build-release.yml`, publishes the pre-release, then calls `deploy-test.yml` with the build's artifact ID. A session later starts the project's promotion entry workflow, which calls `promote-prod.yml`: gate (`release-gate.ts --prod`), then the PROD deploy in the `prod` environment (Shyden's approval), then on a failed smoke a rollback to the release marked latest, which waits for his approval again. Anything needing a write permission (publishing, marking latest) stays in the entry workflow (build-release.yml header: GitHub checks every job's permissions against its caller's, skipped jobs included).

**Tech Stack:** GitHub Actions reusable workflows, TypeScript on Node 26 (`scripts/release-gate.ts`), vitest, `gh attestation verify`.

**Spec:** `docs/superpowers/specs/2026-12-07-ci-and-environments-design.md`, Releases steps 4 to 7 and "One deploy at a time"; ticket shyden-labs/repo-template#319.

## Global Constraints

- The soak is 24 hours (`SOAK_HOURS = 24`); no input, flag or fixture lowers it.
- Only project-specific commands are inputs: bookmark, migrate, restore, deploy, seed, smoke, suites (AC1).
- One deploy at a time per environment: `concurrency: { group: deploy-<environment>, cancel-in-progress: false }`.
- The build is verified before every deploy: SHA-256 matches, and `gh attestation verify <file> --repo "$GITHUB_REPOSITORY" --signer-workflow "$GITHUB_REPOSITORY/.github/workflows/build-release.yml"`.
- Migrations run before the build goes live; a failed migration runs the restore command with the bookmark and deploys nothing.
- repo-template hosts nothing: the self-test never uses an environment named `test` or `prod`, never waits for approval, and passes `dry-run: true` (build from the run's artifact instead of a release asset).
- Actions by exact version tag, `gh actions-lock` rerun after any `uses:` change; `permissions: {}` at workflow level, least privilege per job; every job has `timeout-minutes`.
- Unit tests in under 1 s each; red first on every task; workflow tests red on CI first (commit the self-test cases alone, read each failing by name, then the workflow).
- Docs and comments cite `owner/repo#N`; commit bodies say `Refs`, never a closing keyword.

## Review Focus

1. A migration that fails: TEST and PROD restore from the bookmark and never deploy, and no rollback starts (nothing went live). Pinned by `deploy-test-fail-migrate` (Task 3).
2. A build whose SHA-256 differs from the one build-release reported: it fails before the bookmark, naming both hashes. Pinned by `deploy-test-wrong-sha` (Task 3).
3. A smoke failure after the build went live: only then does rollback start; a failure before going live never rolls back. Pinned by `promote-rollback` and `promote-gate-fail` (Task 4).
4. The very first release fails its smoke: nothing is marked latest, so rollback fails naming "no live release to roll back to". Pinned by the unit test in Task 1.
5. A second promotion started while one runs: it queues behind the first (concurrency, never cancelled). Pinned by the `concurrency` block, read by a unit test of the workflow text in Task 4.

---

### Task 0: The fixture TEST deployment (an external 24-hour wait; do it first)

**Files:** none (a GitHub record); notes in `.superpowers/sdd/319/`.

- [ ] **Step 0:** No project App held `deployments` (measured 2026-12-14 in `~/.claude/scripts/github-app/app_manifest.py`). Shyden chose (2026-12-14, AskUserQuestion) to grant `repo-template-agent` alone "Deployments: read and write" in its GitHub App settings. After GitHub holds it (and the installation accepted it), add `"deployments": "write"` with his ruling to that App's entry in `app_manifest.py`, then mint a fresh token.
- [ ] **Step 1:** As `repo-template-agent[bot]` from the laptop, create a deployment on the pinned pass commit used by `library-pass` (`5346bba02150142cf14104dd2ea9a6c784ccc2f7`), with the body as JSON so `required_contexts` is an empty list: `{"ref":"5346bba02150142cf14104dd2ea9a6c784ccc2f7","environment":"self-test-fixture-test","auto_merge":false,"required_contexts":[],"description":"Fixture for the PROD gate self-test; nothing is deployed"}` sent with `gh api -X POST repos/shyden-labs/repo-template/deployments --input <file>`, then `POST …/deployments/<id>/statuses -f state=success`. Save the deployment ID to `.superpowers/sdd/319/fixture-deployment`. If the API creates an environment `self-test-fixture-test` in the repository, that is expected: it has no rules or secrets.
- [ ] **Step 2:** Read it back: `deployments?sha=5346bba…&environment=self-test-fixture-test` lists it, its newest status is `success` and its creator login ends `[bot]`. Note the status's `created_at`: `promote-pass` (Task 4) can only pass 24 hours after it.

### Task 1: The gate CLI's PROD mode and the rollback target

**Files:**
- Modify: `scripts/release-gate.ts` (`GateInput`, `soak`, `parseArgs`, `main`, `USAGE`)
- Test: `tests/unit/release-gate.test.ts`

**Interfaces:**
- Produces: `GateInput.testEnvironment?: string` (default `'test'`, read by `soak`); CLI `--prod` (a flag with no value: `main` calls `prodGate` instead of `releaseGate`, and says `prod gate: passed on <short sha>`); CLI `--test-environment <name>`; `export function rollbackTarget(repo: string, api: GhApi): string` returning `GET repos/<repo>/releases/latest`'s `tag_name`; CLI `--rollback-target` prints that tag alone and exits 0.

- [ ] **Step 1: Failing tests**, one per case:
  - `soak reads the named TEST environment`: `prodGate({...INPUT, testEnvironment: 'self-test-fixture-test'}, api, NOW)` queries `deployments?sha=<SHA>&environment=self-test-fixture-test&per_page=100`.
  - `main with --prod runs the PROD gate`: answers with a young deployment, `main([...ARGS, '--prod'], say)` returns 1 and says `::error title=prod gate::<short> has soaked on TEST for 3 h; PROD needs 24 h`.
  - `main with --prod passes`: all green and 25 h, returns 0, says `prod gate: passed on <short>`.
  - `--test-environment without a value is a usage error`.
  - `rollbackTarget returns the latest release's tag`: `releases/latest` answers `{tag_name: 'v0.2.0'}` → `'v0.2.0'`.
  - `rollbackTarget with no live release throws`: the api throws a 404 (`gh` exits non-zero) → throws `no live release to roll back to`.
- [ ] **Step 2:** Run `npm run test:unit -- tests/unit/release-gate.test.ts`; each fails by its name.
- [ ] **Step 3:** Implement. `parseArgs` keeps pairs for valued flags and accepts the bare `--prod` and `--rollback-target`; the annotation title is `prod gate` in PROD mode. In `--rollback-target` mode the repo argument alone is required (no SHA, no sign-off flags); update `USAGE` to show all three forms.
- [ ] **Step 4:** Unit suite green; mutate each new branch once (drop the `testEnvironment` default, swap the gate call) and see a test fail, then restore.
- [ ] **Step 5:** Commit `feat: the gate CLI's PROD mode and rollback target (Refs shyden-labs/repo-template#319)`.

### Task 2: Red self-test cases for `deploy-test.yml`

**Files:**
- Modify: `.github/workflows/self-test.yml`
- Create: `.github/workflows/deploy-test.yml` holding only its `on.workflow_call` inputs and outputs and one job that exits 1 with `::error::not written yet` (so the callers parse and run red)

**Interfaces (deploy-test.yml):**
- Inputs: `artifact-id` (required), `sha256` (required), `environment` (default `test`), `working-directory` (default `.`), `node-version-file` (default `docker/node/Dockerfile`), `bookmark-command`, `migrate-command`, `restore-command`, `deploy-command`, `smoke-command` (all required), `seed-command` and `suites-command` (default empty: skipped steps). Each command runs in the working directory with `BUILD` (the build file's absolute path), and the restore command also gets `BOOKMARK` (what the bookmark command printed on its last line).
- Outputs: `deployed` (`true` once the deploy command succeeded), `restored` (`true` once a restore ran).

- [ ] **Step 1:** Add the cases, each calling `deploy-test.yml` after `build-release` with `artifact-id`/`sha256` from it, `environment: self-test-fixture-test`, and commands that act on `$BUILD` without deploying anything (e.g. `deploy-command: test -s "$BUILD" && echo deployed`):
  - `deploy-test-pass` → `assert-deploy-test-pass`: result `success`, `deployed == 'true'`, `restored != 'true'`.
  - `deploy-test-fail-migrate` (`migrate-command: echo "::error title=fixture::migration failed"; exit 1`) → assert result `failure`, `restored == 'true'`, `deployed != 'true'`.
  - `deploy-test-fail-smoke` (`smoke-command: exit 1`) → assert `failure`, `deployed == 'true'`.
  - `deploy-test-wrong-sha` (`sha256: 0000…` 64 zeros) → assert `failure`, `deployed != 'true'`, `restored != 'true'`.
  One job, `assert-deploy-test`, needs all four and checks each (one required check, not four), failing with `::error title=self-test <case>::…` naming what each ended as and what was expected.
- [ ] **Step 2:** Commit alone (`test: red self-test cases for the TEST deploy`), push to a draft PR, read `assert-deploy-test` failing, naming every case (the stub fails every case; `pass` must be red).

### Task 3: `deploy-test.yml`

**Files:** Modify `.github/workflows/deploy-test.yml`; `.github/workflows/actions.lock`.

- [ ] **Step 1:** One job `deploy`, `environment: ${{ inputs.environment }}`, `permissions: { contents: read, attestations: read, actions: read }`, the concurrency block, `timeout-minutes: 30`. Steps: checkout (`persist-credentials: false`), Node from `node-version-file` (copy build-release's step), download the artifact by ID, check its SHA-256 (error names both hashes), verify the attestation, bookmark (saved as a step output), migrate (on failure: run restore with `BOOKMARK`, set `restored=true`, fail naming the migration), deploy (set `deployed=true`), seed if given, smoke, suites if given. Header comment: what it does, design step 4, and that the job's environment makes the deployment record the PROD gate's soak reads.
- [ ] **Step 2:** `gh actions-lock`; workflow-lint locally (`npm run lint:workflows` or the repo's script); push; `assert-deploy-test` green, and the job log shows the deployment under `self-test-fixture-test`.
- [ ] **Step 3:** Commit `feat: the TEST deploy as a reusable workflow (Refs shyden-labs/repo-template#319)`.

### Task 4: `promote-prod.yml` (red cases, then the workflow)

**Interfaces (promote-prod.yml):**
- Inputs: `tag` (required), `sha` (required), `signoff-context`, `signoff-app`, `required-checks` (as release-library.yml), `test-environment` (default `test`), `prod-environment` (default `prod`), `asset-name` (the release asset holding the build; required), the same seven commands as deploy-test.yml, `dry-run` (default `false`; when `true` the build comes from `artifact-id`/`sha256` inputs instead of the release, both then required).
- Jobs: `gate` (`permissions: contents, checks, statuses, pull-requests, deployments, issues: read`; runs `release-gate.ts … --prod --test-environment …`), `deploy` (needs gate; environment `prod-environment`; downloads `gh release download "$TAG" -p "$ASSET"` or the dry-run artifact; SHA-256 against the release asset's digest; then the deploy-test.yml steps without seed or suites), `rollback` (needs deploy; `if: ${{ failure() && needs.deploy.outputs.deployed == 'true' }}`; environment `prod-environment`, so it waits for Shyden's approval and GitHub notifies him as required reviewer; `release-gate.ts <repo> --rollback-target` picks the tag; downloads that release's asset (dry-run: the same artifact); verifies; deploy; smoke).
- Outputs: `promoted` (`true` when deploy and smoke passed), `rolled-back-to` (the tag, when rollback ran).
- The entry workflow (not here) marks the release latest when `promoted == 'true'`: `gh release edit "$TAG" --prerelease=false --latest` (Task 5 documents it).

- [ ] **Step 1: Red cases** in self-test.yml, each caller granting the gate's reads (`contents`, `checks`, `statuses`, `pull-requests`, `deployments`, `issues`: read) plus `attestations: read` and `actions: read` for the deploy; all `dry-run: true`, `prod-environment: self-test-fixture-prod`, `test-environment: self-test-fixture-test`, the `library-pass` required-checks list, sign-off `self-test / fixture-sign-off` by `repo-template-agent[bot]`, the build from the `build-release` job:
  - `promote-pass` (`sha: 5346bba…`, `tag: v0.0.0`) → assert `success`, `promoted == 'true'`. Green only 24 h after Task 0's status.
  - `promote-gate-fail` (`sha:` the PR head) → assert gate `failure` naming the soak, deploy `skipped`, `rolled-back-to` empty.
  - `promote-rollback` (pass SHA, `smoke-command: exit 1`) → assert `failure`, `rolled-back-to` equals `gh api repos/$GITHUB_REPOSITORY/releases/latest --jq .tag_name` read in the assert job.
  - A unit test in `tests/unit/` reading `promote-prod.yml` and `deploy-test.yml` as YAML: each deploy job has `concurrency.cancel-in-progress === false` and a group naming its environment input (Review Focus 5).
  Stub `promote-prod.yml` failing as in Task 2; commit alone, push, read each failing by name.
- [ ] **Step 2:** Write the workflow; `gh actions-lock`; lint; push; all asserts green (`promote-pass` once the 24 h have passed: if not yet, the PR waits; never lower it).
- [ ] **Step 3:** Commit `feat: the PROD promotion, gate and rollback as a reusable workflow (Refs shyden-labs/repo-template#319)`.

### Task 5: Docs, and adding the new asserts to main's required checks

**Files:** `docs/release-process.md`, `docs/adopting.md`, `README.md` if it lists workflows.

- [ ] **Step 1:** release-process.md: steps 4 to 7 as the project sees them, the entry-workflow snippets (publish pre-release then call deploy-test.yml; a `workflow_dispatch` promotion calling promote-prod.yml then marking latest), the `prod` environment with `ShydenMcM` as required reviewer and `main`-only deployment branches, and release notes drafted before promoting. adopting.md: the inputs each project supplies (Wrangler D1 commands as the example: `wrangler d1 time-travel info` for the bookmark, `wrangler d1 time-travel restore --bookmark "$BOOKMARK"`, `wrangler d1 migrations apply --remote`, `wrangler deploy --no-bundle`).
- [ ] **Step 2:** Any README/doc text pinned by unit tests: rerun the unit suite after the edit.
- [ ] **Step 3:** Ask Shyden (his admin step, in his own terminal) to add `self-test / assert-deploy-test` and `self-test / assert-promote-*` to main's required checks; merge when every check on the head SHA ran and passed.
- [ ] **Step 4:** Tell every session which files changed and why (AC3); tell shyden-co-uk that the pilot (shyden-labs/shyden.co.uk#1419) can wire it. shyden-labs/repo-template#319 stays open until v0.3.0 is tagged when Shyden says and the pilot's real deploy proves it (AC4).
