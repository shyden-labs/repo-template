# Release entry workflow and hotfix path Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan
> task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A web project copies two workflows from the template: `release-web.yml`, which turns a `v*` tag into an attested pre-release on TEST, and `promote-web.yml`, which promotes it to PROD and puts back on TEST the candidate a hotfix replaced (shyden-labs/repo-template#313).

**Architecture:** Both are entry workflows, run on GitHub events only. They are skipped in repo-template itself, as `release-library.yml` is, and they call the reusable `build-release.yml`, `deploy-test.yml` and `promote-prod.yml`. Every decision they make lives in a unit-tested script: `scripts/release-gate.ts` (entry gate, soak, the candidate to put back) and the new `scripts/release-publish.ts` (the `gh release create` command). The pull-request self-test runs those scripts read-only or with `--dry-run`. It never calls the entry workflows, because their write permissions would then have to be granted to every pull-request run (Shyden's ruling, 2026-12-14, least privilege).

**Tech Stack:** GitHub Actions, TypeScript run by Node 26 (`node scripts/x.ts`), Vitest, `gh`.

**Spec:** `docs/superpowers/specs/2026-12-07-ci-and-environments-design.md`, Releases steps 2, 3, 6 and 8. The ticket's ACs and Shyden's two rulings are in shyden-labs/repo-template#313 (comment 7687548080).

## Global Constraints

- Branch `313-release-entry`, stacked on `origin/319-prod-gate` (0ec8ecc). Merge `319-prod-gate`, and later `main`, into it. Never rebase or force-push. The draft PR's base is `319-prod-gate`, retargeted to `main` once shyden-labs/repo-template#319 merges.
- Strict TDD. Every test runs red before its code exists. A self-test case is red on CI, read by name, before its code is written (commit the tests alone, push, read the run). A slip means starting again on a fresh branch.
- Unit tests: under 1 s each. No process start and no network: `gh` is injected (`GhApi`, a runner function), as `release-gate.ts` already does.
- Publish command, verbatim from the design: `gh release create <tag> --verify-tag --prerelease --generate-notes <asset>`.
- A release tag is exactly `vX.Y.Z` (`/^v\d+\.\d+\.\d+$/`). Versions start at 0.
- The soak is 24 h and is never lowered.
- Least privilege. Only a publish or mark-latest job holds `contents: write`. A job that publishes or deploys restores no cache.
- `uses:` names each action by its exact version tag, as the existing workflows do. Any new `uses:` needs Shyden to run `cd /Users/shyden/Developer/Repos/repo-template && HOME=/Users/shyden gh actions-lock` in his own terminal before the push that adds it.
- Commit titles follow Conventional Commits and bodies say `Refs shyden-labs/repo-template#313`, never a closing keyword.
- Write `owner/repo#N` in every comment and doc, never a bare `#N`.
- The existing guards apply to the new workflows: `tests/unit/download-retries.test.ts` (each download retried in its own step) and `tests/unit/deploy-concurrency.test.ts` (deploys queue per environment). Run both after Tasks 5 to 7.
- No retries, except a failed download, retried in its own step as `promote-prod.yml`'s "Take the release's build" does.
- Real deploys need the Cloudflare credentials from shyden-labs/repo-template#356. That is out of scope here; the entry workflows pass none until shyden-labs/repo-template#356 adds them.

## Review Focus

1. A tag that is not `vX.Y.Z` (`v1.2.3-rc.1`, `v1.2`) must publish nothing and say why. Task 4 tests both.
2. A tag on a commit that is neither on `main` nor the head of a `hotfix/vX.Y.Z` branch must stop before the build. Task 1 tests both refusals.
3. Promoting a hotfix with no newer pre-release (nothing was on TEST) redeploys nothing, and the redeploy job is skipped, not failed. Task 3 tests the empty answer; Task 7's `if:` is tested.
4. A draft release, or a pre-release older than the promoted tag, is never put back on TEST. Task 3 tests both.
5. While a hotfix occupies TEST, the candidate it replaced must not pass the PROD gate on its old soak. Task 2 tests that the newest TEST deployment being another commit refuses.

---

### Task 1: The entry gate

**Files:**
- Modify: `scripts/release-gate.ts` (export `entryGate`, add the `--entry` mode to `main`)
- Test: `tests/unit/release-gate.test.ts`

**Interfaces:**
- Consumes: the existing private `onMainOrHotfix(input, api)` and `requiredChecks(input, api)`.
- Produces: `export function entryGate(input: Pick<GateInput, 'repo' | 'sha' | 'requiredChecks'>, api: GhApi): string[]`, returning the reasons it refuses (empty means pass). CLI: `node scripts/release-gate.ts <owner/repo> <sha> --entry [--required-checks a,b]`, which exits 1 and prints each reason, or prints `entry gate passed for <short sha>`.

- [ ] **Step 1: Write the failing tests.** Add `describe('entryGate')` with three tests. `passes a commit on main whose required checks passed` expects `[]`. `refuses a commit on no release branch` expects `['<12-hex> is not on main or a hotfix/vX.Y.Z branch']`. `does not ask for the device sign-off` asserts that no API path ending in `/statuses` with the sign-off context is read. Add two `main` tests: `--entry passes`, which checks the printed line and exit 0, and `--entry with --prod is refused as usage`, which checks exit 2 and the usage text. Reuse the file's existing fake `GhApi` builders.
- [ ] **Step 2: Run it red.** Run `npx vitest run --config vitest.unit.config.ts tests/unit/release-gate.test.ts`. Expected: the five new tests fail ("entryGate is not a function" or the usage result).
- [ ] **Step 3: Implement.** `entryGate` returns `onMainOrHotfix` reasons, then `requiredChecks` reasons. Add `--entry` to the flag parser as a boolean, exclusive with `--prod`, `--signoff-context` and `--signoff-app`. Extend the usage string and the header comment.
- [ ] **Step 4: Run it green.** Run the same command. Expected: all pass, and the file's coverage stays 100%.
- [ ] **Step 5: Commit.** Title: `feat: the release entry gate, without the device sign-off`.

### Task 2: The soak restarts when a candidate goes back on TEST

**Files:**
- Modify: `scripts/release-gate.ts` (`soak`)
- Test: `tests/unit/release-gate.test.ts`

**Interfaces:**
- Produces: no new names. `prodGate`'s soak reason strings stay as they are, plus one new reason: `<short sha> is not what TEST runs now (<short other sha> is); redeploy it to TEST first`.

- [ ] **Step 1: Write the failing tests.** `counts the soak from the newest successful TEST deployment`: two successes, 30 h and 2 h ago, are expected to give `... has soaked on TEST for 2 h; PROD needs 24 h`. `refuses a candidate that another commit replaced on TEST`: the newest success in `repos/<repo>/deployments?environment=test&per_page=100` is for another sha, so expect the new reason. Change the one existing test that relied on the earliest success, saying why in the commit.
- [ ] **Step 2: Run it red.** Same command. Expected: both new tests fail.
- [ ] **Step 3: Implement.** Use `Math.max` over the sha's successes. Before that, read the environment's deployments without `sha=`, take the newest one with a `success` status, and refuse when its `sha` differs.
- [ ] **Step 4: Run it green.** Expected: pass, coverage 100%.
- [ ] **Step 5: Commit.** Title: `fix: the soak counts from the candidate's latest TEST deployment`.

### Task 3: The candidate a hotfix replaced

**Files:**
- Modify: `scripts/release-gate.ts`
- Test: `tests/unit/release-gate.test.ts`

**Interfaces:**
- Produces: `export function candidateAfter(repo: string, tag: string, api: GhApi): string`, the newest non-draft pre-release whose `vX.Y.Z` is above `tag` by SemVer order, or `''`. It reads `repos/<repo>/releases?per_page=100`. CLI: `node scripts/release-gate.ts <owner/repo> --candidate-after <vX.Y.Z>`, which prints the tag or an empty line and exits 0. It exits 2 for a tag that is not `vX.Y.Z`.

- [ ] **Step 1: Write the failing tests.** `picks the newest pre-release above the tag`: the releases are v0.2.0 (latest), v0.2.1 (the hotfix, promoted), v0.3.0 and v0.4.0 (pre-releases). After v0.2.1 the answer is `v0.4.0`. `ignores drafts and older pre-releases`, and `answers empty when nothing is newer`. `orders by SemVer, not text`: after v0.9.0, v0.10.0 is picked over v0.9.1. Add the CLI tests: an empty line printed with exit 0, and a bad tag giving exit 2.
- [ ] **Step 2: Write the failing self-test case.** Job `candidate-after-live` runs `node scripts/release-gate.ts "$GITHUB_REPOSITORY" --candidate-after v0.0.0` against repo-template's real releases (read-only, `contents: read`) and asserts exit 0 and one line matching `^(v[0-9]+\.[0-9]+\.[0-9]+)?$`. Commit the unit tests and this job alone, push, and read `self-test / candidate-after-live` failing by name (today's CLI answers it with usage, exit 2). The unit tests fail locally too.
- [ ] **Step 3: Implement.** Compare the three numbers. Skip `draft: true`, `prerelease: false`, and any tag name not matching `vX.Y.Z`.
- [ ] **Step 4: Run it green.** Expected: pass, coverage 100%.
- [ ] **Step 5: Commit.** Title: `feat: name the candidate a hotfix replaced on TEST`.

### Task 4: The publish command, proven by a dry run

**Files:**
- Create: `scripts/release-publish.ts`
- Test: `tests/unit/release-publish.test.ts`
- Modify: `.github/workflows/self-test.yml` (jobs `release-publish-dry` and `assert-release-publish`)

**Interfaces:**
- Produces: `export function publishArgs(tag: string, asset: string): string[]`, returning `['release', 'create', tag, '--verify-tag', '--prerelease', '--generate-notes', asset]`. Also `export function main(args: string[], run: (args: string[]) => void, say: (line: string) => void, fileSize: (path: string) => number): number`. CLI: `node scripts/release-publish.ts <vX.Y.Z> <asset path> [--dry-run]`. With `--dry-run` it prints `would run: gh <args joined by spaces>`. Exit codes: 0 done, 1 refused (a bad tag, or a missing or empty asset), 2 usage. The script ends with `runIfEntry` from `scripts/cli.ts`, as the other scripts do.

- [ ] **Step 1: Write the failing unit tests.** `publishArgs` is checked for the exact verbatim order. Refusals are checked for `v1.2.3-rc.1`, `v1.2`, an asset of size 0 and a missing asset, each giving exit 1 and a reason naming the input. The dry run prints and never calls `run`. A real run calls `run` once with `publishArgs`.
- [ ] **Step 2: Write the failing self-test case.** `release-publish-dry` needs `build-release`, with permissions `contents: read` and `actions: read`. It downloads the build and runs `node scripts/release-publish.ts v0.0.0 build/<file> --dry-run`, tee-ing the output to a file it uploads. `assert-release-publish` checks the job succeeded and the line is exactly `would run: gh release create v0.0.0 --verify-tag --prerelease --generate-notes build/ci-fixture-pass-0.0.0.tgz`. Commit the unit tests and the self-test jobs with only a stub script that exits 2.
- [ ] **Step 3: Run it red.** Run the unit tests locally: they fail. Push and read the run: `self-test / assert-release-publish` fails by name.
- [ ] **Step 4: Implement** `scripts/release-publish.ts`.
- [ ] **Step 5: Run it green.** Unit tests locally and the self-test on CI: `assert-release-publish` passes, and every other job is unchanged against run 49194853172's list.
- [ ] **Step 6: Commit and push.** Title: `feat: the pre-release publish command, proven by a dry run`.

### Task 5: deploy-test.yml takes a release's build

**Files:**
- Modify: `.github/workflows/deploy-test.yml` (inputs `tag`, `sha`, `asset-name`, and a release step)
- Test: `tests/unit/release-workflows.test.ts` (create). It parses the YAML with `import { parse } from 'yaml'`, as `tests/unit/visual-workflow.test.ts` does.

**Interfaces:**
- Produces: in `deploy-test.yml`, the new optional inputs `tag`, `sha` and `asset-name`. When `tag` is set, the build comes from the release asset (the same digest-then-download step as `promote-prod.yml`'s "Take the release's build", with 3 tries) and the attestation's `--source-digest` is `inputs.sha`. Otherwise both stay as they are now.

- [ ] **Step 1: Write the failing test.** `deploy-test takes the release's build when a tag is given` asserts: the artifact download step has `if: ${{ !inputs.tag }}`, a release step has `if: ${{ inputs.tag }}`, and the verify step's `--source-digest` reads `inputs.tag && inputs.sha || github.sha`. This is a structure test. The real path is first measured in the pilot, the same as `promote-prod.yml`'s release path. State that in the ticket's result.
- [ ] **Step 2: Run it red.** Run `npx vitest run --config vitest.unit.config.ts tests/unit/release-workflows.test.ts`. Expected: it fails.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run it green.** Then push. The self-test's `assert-deploy-test` must stay green, since the artifact path is unchanged.
- [ ] **Step 5: Commit.** Title: `feat: deploy-test takes a release's build`.

### Task 6: release-web.yml, the tag's entry workflow

**Files:**
- Create: `.github/workflows/release-web.yml`
- Test: `tests/unit/release-workflows.test.ts`

**Interfaces:**
- Consumes: `release-gate.ts --entry` (Task 1), `release-publish.ts` (Task 4), `build-release.yml`, and `deploy-test.yml`.
- Produces: the jobs `gate`, then `build`, then `publish`, then `test`. It runs `on: push: tags: ['v*']`, and the gate's `if:` is `${{ !github.event.repository.is_template }}`. Commands are npm scripts the project defines (added to the adopting contract in Task 8): `release:build` (writes `release/build.tgz`), `db:bookmark`, `db:migrate`, `db:restore`, `deploy:release`, `db:seed`, `test:smoke` and `test:suites`.

- [ ] **Step 1: Write the failing tests.** The trigger is only `push` tags `v*`. The gate is skipped in a template repository. The `needs` chain is gate, then build, then publish, then test. Only `publish` holds `contents: write` (plus `actions: read`). `publish` runs `node scripts/release-publish.ts "$GITHUB_REF_NAME" <file>` without `--dry-run`, and restores no cache. `test` calls `deploy-test.yml` with environment `test` and the build's outputs. Top-level permissions are `{}`.
- [ ] **Step 2: Run it red.** Expected: fail, because the file is missing.
- [ ] **Step 3: Write the workflow.** Have the Shyden-run `gh actions-lock` done if any new `uses:` appears. Run the local workflow checks (`npm run workflow-lint` or its documented command) and zizmor.
- [ ] **Step 4: Run it green.** Unit tests locally, then push; `workflow-lint` is green on CI.
- [ ] **Step 5: Commit.** Title: `feat: release-web.yml, a web project's tag entry workflow`.

### Task 7: promote-web.yml, promotion and the candidate put back

**Files:**
- Create: `.github/workflows/promote-web.yml`
- Test: `tests/unit/release-workflows.test.ts`

**Interfaces:**
- Consumes: `promote-prod.yml` (outputs `promoted`, `rolled-back-to`), `release-gate.ts --candidate-after` (Task 3), and `deploy-test.yml` in release mode (Task 5).
- Produces: `on: workflow_dispatch` with the input `tag` (required) and the jobs `promote`, then `mark-latest`, then `candidate`, then `redeploy`. `mark-latest` runs `gh release edit "$TAG" --prerelease=false --latest` when `promoted == 'true'`, holding `contents: write` only. `candidate` prints `tag=<answer>` to its outputs. `redeploy` runs `if: ${{ needs.candidate.outputs.tag != '' }}` and calls `deploy-test.yml` with `tag`, the tag's commit as `sha`, and `asset-name: build.tgz`.

- [ ] **Step 1: Write the failing tests.** The unit structure tests check that the chain, the permissions and both `if:` conditions are exactly as above. Run them red locally (the file is missing).
- [ ] **Step 2: Implement.** Pass the tag's commit to `promote` from a first step that reads `gh api repos/$GITHUB_REPOSITORY/commits/$TAG --jq .sha`.
- [ ] **Step 3: Run it green.** Locally, then on CI.
- [ ] **Step 4: Commit.** Title: `feat: promote-web.yml puts the replaced candidate back on TEST`.

### Task 8: Docs and the starter's contract

**Files:**
- Modify: `docs/release-process.md` (the web release section; delete "the entry workflow that publishes a release are first built and proven in the shyden.co.uk pilot"), `docs/adopting.md` (the file table rows for `release-web.yml`, `promote-web.yml` and `scripts/release-publish.ts`; the npm-script rows from Task 6), and the header comment of `.github/workflows/build-release.yml`.
- Test: `tests/unit/script-contract.test.ts` (the adopting table). Extend that test with the new rows and see it fail first.

- [ ] **Step 1:** Extend the adopting test, and run it red.
- [ ] **Step 2:** Edit the docs, and run the test green. Then rerun the whole unit suite, since tests pin doc text.
- [ ] **Step 3: Commit.** Title: `docs: the web release entry and hotfix path`. Then post the results per AC on shyden-labs/repo-template#313, each one with the run that measured it. AC1 and AC2's real publish and redeploy stay assumed until the pilot runs them; say so, and leave the ticket open until they are measured there.
