# Every project calls the template's CI (reusable workflows at a release)

shyden-labs/repo-template#361. Shyden, 2026-12-17: *"when we change something with the repo template … all other
projects are updated to it automatically"*. Model confirmed 2026-12-18 (AskUserQuestion). This replaces the
"copy, and nothing calls repo-template afterwards" model of `docs/adopting.md` for the workflows. ESLint and
Prettier config move to a package separately (shyden-labs/repo-template#391).

## Standards adopted (sources)

- **Sharing CI:** reusable workflows (`on: workflow_call`), called as
  `uses: shyden-labs/repo-template/.github/workflows/<file>.yml@<ref>` (docs.github.com, "Reusing workflows").
- **Pinning the call:** GitHub's "Workflow dependency lockfiles": *"It doesn't pin calls to reusable workflows
  (`jobs.<job_id>.uses`). To pin a reusable workflow, reference it by its full commit SHA."* So a project calls
  `@<40-hex SHA> # vX.Y.Z`, the same form the template already uses for what a lockfile cannot cover.
- **Whose lockfile:** *"A reusable workflow's dependencies are covered by the lockfile of the repository where
  it's defined, not by the lockfile of the repository that calls it."* repo-template's `actions.lock` covers
  everything inside the called workflows; a project's own `actions.lock` covers only its entry files' actions.
- **Keeping it current:** Dependabot's `github-actions` ecosystem updates reusable-workflow references, SHA and
  version comment (github.blog changelog 2023-03-13; docs.github.com, "Keeping your actions up to date with
  Dependabot"). A bump changes no lockfile entry (the call is not in the lockfile).
- **Auto-merge:** Shyden, 2026-12-18: every green template bump auto-merges, patch and minor, 0.x included
  (he chose it over SemVer §4's 0.x caution). The existing `dependabot-automerge.yml` already merges patch and
  minor; `dependabot/fetch-metadata` labels v0.3.2 → v0.4.0 `semver-minor` (measured, comment on shyden-labs/repo-template#361).

## Measured

- A `$/` composite action inside a called workflow has the whole template repository beside it, at the called
  commit, for a caller in the template (run 50245141538) and in another repository (shyden-labs/shyden.co.uk
  run 50260286897: `scripts present=yes`, `pr-title exit=0`). `job_workflow_sha` was empty there, so nothing
  relies on it.
- Every script a workflow runs (`npm-ci.ts`, `pr-title.ts`, `release-gate.ts`, `release-publish.ts`,
  `run-jobs.ts`, `playwright-image.ts`) imports only `node:` modules and `./cli.ts` / `./tools.ts`, so it runs
  from the template's folder with no install. `scripts/workflow-lint/` imports npm packages
  (`@actions/languageservice`, `yaml`, `esbuild`, `vscode-languageserver-textdocument`).

## Design

1. **`.github/actions/template-root`**: a composite action whose output `path` is the repository root beside
   it (`$GITHUB_ACTION_PATH/../../..`, resolved), failing by name if `scripts/cli.ts` is not there. Every job
   that runs a template script uses it (`uses: $/.github/actions/template-root`, `id: template`), and each such
   step sets `TEMPLATE_ROOT: ${{ steps.template.outputs.path }}` in its `env` and runs
   `node "$TEMPLATE_ROOT/scripts/<x>.ts"`. An output, not an environment-file write: zizmor refuses those
   (run 50276374078), and GitHub's checker cannot see a value set at run time in an expression.
   The project's own files (`docker/node/Dockerfile`, `package.json`, its workflows) are still read from the
   checkout. In the template's own runs `TEMPLATE_ROOT` is the same commit, so the self-test proves the path.
2. **workflow-lint** installs the template's own dependencies in `TEMPLATE_ROOT` (`npm ci` there, cached on the
   template's lockfile) and lints the caller's `.github/`. A project no longer needs those packages.
3. **Attestation signer:** `deploy-test.yml` and `promote-prod.yml` verify with
   `--signer-workflow shyden-labs/repo-template/.github/workflows/build-release.yml` (the called build is the
   signer, `gh attestation verify` help), not `$GITHUB_REPOSITORY/...`. In the template the two are the same.
4. **Entry workflows' script steps use the same action.** `release-web.yml` (gate, publish) and `promote-web.yml`
   (candidate) run `node "$TEMPLATE_ROOT/scripts/…"` after `uses: $/.github/actions/template-root`. A project's
   copy names it `shyden-labs/repo-template/.github/actions/template-root@vX.Y.Z`: an action, so the project's
   own `actions.lock` records it and Dependabot bumps it with the workflow calls. (Chosen over moving those jobs
   into a new reusable workflow: same reach, far less change.) Template-only jobs (`self-test`) stay in the
   template's `pull-request.yml` alone.
5. **Entry files from the release, by one documented command** (`docs/adopting.md`, step 2): the template's
   entry files at the tag, with `uses: $/.github/workflows/<f>` rewritten to
   `uses: shyden-labs/repo-template/.github/workflows/<f>@<SHA> # <tag>` and `uses: $/.github/actions/template-root`
   to `uses: shyden-labs/repo-template/.github/actions/template-root@<tag>`; the template-only `self-test` job is
   deleted by hand. Chosen over a `callers/` folder and a pinning script (keep it simple: no new code to keep
   in step with the entry files).
6. **`docs/adopting.md`** describes calling: copy `callers/` (pinned by the script), `dependabot.yml`'s
   `github-actions` ecosystem with a `repo-template` group, and no copied workflow or script. Projects that
   copied earlier delete those copies in the same PR.

## Proof (the ticket's ACs)

- AC1: the pilot (shyden.co.uk, shyden-labs/shyden.co.uk#1419) calls every workflow at the release, green on a PR.
- AC3: `docs/adopting.md` and the Dependabot example, tested by the unit suite.
- AC4: cut a patch release; the pilot's Dependabot PR opens, goes green and auto-merges with no session acting.
- AC5: every project session told, with the migration steps.

## Tasks (each red first)

1. template-root action + every reusable workflow runs scripts from `TEMPLATE_ROOT` (unit test: no reusable
   workflow runs `scripts/` except through `$TEMPLATE_ROOT`).
2. workflow-lint installs and runs from `TEMPLATE_ROOT`.
3. Attestation signer pinned to repo-template's build (unit test on both files).
4. Entry files' script steps through template-root (unit test over every workflow but the template-only ones).
5-6. `docs/adopting.md` rewrite with the command (unit tests on its text; the command dry-run on the template's
   own entry files).
7. Release (Shyden says when), pilot, patch release for AC4.
