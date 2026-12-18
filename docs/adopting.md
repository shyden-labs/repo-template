# Adopting the template's CI

How a project switches to repo-template's CI, step by step (shyden-labs/repo-template#314). Each project
copies the template's files into its own repository; nothing in the copy calls repo-template afterwards. The
design is `docs/superpowers/specs/2026-12-07-ci-and-environments-design.md`; this guide is the order of work.

Every step below is one pull request on a ticket branch, made with `git switch -c` in the project's own
checkout. Each pull request names the template release it copies from, such as `v0.2.0`.

Steps 1 to 5 are the order for a repository that deploys nothing (`--kind starter`). A live web app keeps
deploying and merging throughout its switch, so it follows [A live web app's switch
order](#a-live-web-apps-switch-order), which uses the same steps in a different order.

## 1. List the old CI, then remove it

The design starts over: the old CI goes, rather than being merged with the new one. Before removing
anything, write the list into the ticket:

1. Every file in `.github/workflows/` and `.github/actions/`.
2. Every script whose only caller is one of those workflows: `grep -rn "<script path>" .github .husky package.json`
   for each file under `scripts/` (or wherever the project keeps them).
3. Every test that exists only to check a workflow or one of those scripts (for example, tests that read
   workflow files).
4. Every git hook the project installs (`.husky/`, `.githooks/`, `core.hooksPath`, a `prepare` script).
5. The project's own scheduled jobs (a workflow with `on: schedule`). These are kept as jobs, and step 4
   below moves them.

Then remove items 1 to 4 in one pull request, keeping the scheduled jobs' own scripts. A test that also
checks product behaviour stays.

## 2. Copy the template's files

From the template release named in the pull request, copy:

| Files | What they are |
| --- | --- |
| `.github/workflows/pull-request.yml`, `checks.yml`, `sonarcloud.yml` | The pull-request checks. Edit `pull-request.yml`'s SonarCloud project key and source folders. |
| `.github/workflows/workflow-lint.yml`, `scripts/workflow-lint/` | The workflow checks (GitHub's checker, shellcheck, zizmor, the lockfile). |
| `.github/workflows/build-release.yml` | The release build. |
| `.github/workflows/release-web.yml`, `promote-web.yml`, `deploy-test.yml`, `promote-prod.yml`, `scripts/release-gate.ts`, `scripts/release-publish.ts` | A web project's release: the tag's pre-release and TEST deploy, then the promotion to PROD, which puts back on TEST the candidate a hotfix replaced (`docs/release-process.md`). Copied unchanged; the project provides the release scripts below, and puts `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` in its `test` environment (Non-Prod account) and its `prod` environment (production account), never at repository level. |
| `workers/front-door/` | A web app's front door, forwarding `dev.`, `test.` and pull-request preview addresses to the non-prod account. It is an npm workspace: add `workers/front-door` to `package.json`'s `workspaces`, replace the example values in its `cloudflare.config.ts`, and deploy it with `cf deploy` from its folder, through the `prod` environment. |
| `.github/workflows/release-library.yml`, `scripts/release-gate.ts`, `scripts/device-signoff.ts` | A library's release to npm; libraries only. See [A library's npm setup](#a-librarys-npm-setup). |
| `.github/workflows/visual.yml`, `visual-capture.yml`, `scripts/playwright-image.ts` | A web app's visual baseline check and its by-hand baseline capture; call `visual.yml` from the pull-request workflow. Its image is one literal pinned by digest: set it, in both places, to the image of the project's locked `@playwright/test`, and move it with every bump of that (the check's first step fails until it does). |
| `.github/workflows/daily.yml`, `token-expiry.yml`, `.github/actions/heartbeat/` | The daily jobs and their heartbeat (step 4). |
| `.github/workflows/dependabot-automerge.yml`, `.github/dependabot.yml` | Dependabot. List the project's own ecosystems in `dependabot.yml`. |
| `scripts/npm-ci.ts`, `scripts/cli.ts`, `scripts/tools.ts`, `scripts/pr-title.ts` | Scripts the workflows run. |
| `scripts/repo-setup.ts` | The repository's rulesets, settings, security and environments (step 5). |
| `docker/node/Dockerfile` | The one exact Node version CI reads. |
| `.husky/pre-commit`, `package.json`'s `lint-staged` block | The local hook (step 3). |

Two shared files are merged rather than copied, because a project may need to add to them: `eslint.config.js`
and `.prettierrc.json` (step 3 says how). Every other file above is copied as is.

The template's self-test (`self-test.yml`, `tests/fixtures/ci/`) stays in the template: it proves the
workflows, and a project's own pull requests prove its copy. Then run `gh actions-lock` on the branch:
the repository's "Require lockfile" policy refuses to start any workflow missing from
`.github/workflows/actions.lock`.

### A library's npm setup

Once, before the first release through `release-library.yml`:

1. Set the repository variable `RELEASE_APP_LOGIN` to the project's App, such as `playwright-devices-agent[bot]`.
2. Make `package.json`'s `repository.url` match the GitHub repository exactly; npm compares the two.
3. Shyden adds the trusted publisher in the package's settings on npmjs.com: GitHub Actions, the repository,
   workflow filename `release-library.yml`, no environment, and `npm stage publish` as the only allowed action.
4. Shyden sets the package's publishing access there to require two-factor authentication and disallow tokens.

## 3. ESLint, Prettier, husky and lint-staged

1. Add the template's exact devDependency versions of `eslint`, `@eslint/js`, `typescript-eslint`,
   `prettier`, `husky` and `lint-staged`, and the `prepare: husky` script.
2. Add the scripts in the contract below that the project does not have yet. Each one fails on any finding
   (ESLint with `--max-warnings 0`).
3. Run `npm run format` once and commit the result on its own, so no later diff mixes formatting with change.
4. Fix every lint finding. A rule is never loosened to make a finding go away, and an exemption is Shyden's
   call, case by case.

### Merging `eslint.config.js` and `.prettierrc.json`

The template's two files are the base, and a project only adds to them. It never removes or loosens one of
the template's entries, and where an option differs, the template's wins. A project whose old config had
other options reformats once, in step 3's own formatting commit.

A framework (such as Astro) is added one way, the way its plugins document it:

- **ESLint:** after the template's entries, spread the framework plugin's recommended flat config, and add
  one block scoped to the framework's files for any parser options it needs. For Astro, per
  `eslint-plugin-astro`'s README:

  ```js
  import eslintPluginAstro from 'eslint-plugin-astro';
  // after the template's entries, inside defineConfig(...):
  ...eslintPluginAstro.configs.recommended,
  ```

- **Prettier:** add the plugin to `plugins` and name its parser in `overrides`, as the plugin's README
  recommends. For Astro, per `prettier-plugin-astro`'s README:

  ```json
  {
    "printWidth": 140,
    "singleQuote": true,
    "plugins": ["prettier-plugin-astro"],
    "overrides": [{ "files": "*.astro", "options": { "parser": "astro" } }]
  }
  ```

The plugins are exact devDependencies, like the template's own.

The pre-commit hook formats and lints the staged files only. Nothing runs on push: run the unit suite by
hand before each push, and CI runs everything on the pull request.

## 4. Scheduled jobs and their heartbeat

Every scheduled job runs from `daily.yml` (or a sibling with its own schedule) and pings a Healthchecks.io
check with its outcome, so a run that fails or never arrives emails Shyden.

1. Make each job a reusable workflow (`on: workflow_call`) that ends with the `heartbeat` action, passing
   its outcome, like `token-expiry.yml`.
2. Call it from `daily.yml` with its ping address as a secret (`HEALTHCHECK_<JOB>_URL`).
3. Create the Healthchecks.io check with the job's schedule and a grace period, and store its ping address
   as that secret. Creating the check and the secret is Shyden's.

## 5. Set up the repository

As the operator, in Shyden's own terminal (rulesets and environments need admin rights):

```sh
node scripts/repo-setup.ts <owner/repo> --kind starter|web --release-app <app id> --check <context>=<app id> ...
```

- `--kind web` for a web app, which creates the `dev`, `test` and `prod` environments; `--kind starter` for
  a repository that deploys nothing.
- `--release-app` is the ID of the project's own App (its settings page on GitHub, "App ID"). Only that App
  can then create, move or delete a `v*` tag, so nobody else can start a release.
- One `--check` per required check, each with the id of the app that posts it (GitHub Actions 15368,
  Codecov 254, SonarCloud 12526).
- Always give `--check "SonarCloud Code Analysis=12526"`: `sonarcloud.yml` sends the analysis but does not wait
  for its result, so SonarCloud's own check run is the only check that waits on the Sonar quality gate. Without
  it, `main` takes a pull request that fails the gate.
- It reads everything back and fails naming what falls short, including any environment outside its kind.
  It never deletes an environment.
- The "Require lockfile" Actions policy has no API: add it by hand in Settings, Actions, Policies.
- It writes the new `main`, `hotfix/*` and `release-tags` rulesets first, then deletes every other repository ruleset
  (`develop`'s included). It does not touch classic branch protection: if
  `gh api repos/<owner/repo>/branches/<branch>/protection` answers for a branch, delete that protection by
  hand once the rulesets read back.

## Where each kind of test runs

Shyden's rulings (shyden-labs/repo-template#327, 2026-12-08), each researched against Google's test sizes
("Software Engineering at Google", chapters 11 and 23), Microsoft's test levels ("Shift testing left with
unit tests") and Playwright's documentation. A project's old suites move to these places, or go.

| Kind | What it may use | Where it runs |
| --- | --- | --- |
| Unit, and in-process suites such as guards and simulations | One process, mocks for every service; file reads allowed; each test under 1 s | The unit suite (`test:coverage`), on every pull request |
| Integration | Real processes and local servers (scripts, git in a temporary repository, a local Functions server), nothing outside the runner | The `integration` check (`test:integration`), on every pull request |
| Visual baselines | The built site on localhost, in the pinned Playwright image the baselines were made in | A required check on every pull request; baselines are rewritten only by a by-hand capture workflow in the same image. The template's `visual.yml`, with `visual-capture.yml` to rewrite baselines (shyden-labs/repo-template#333) |
| End-to-end | A deployed environment through real browsers, sharded the way Playwright documents (one job per shard, merged blob reports) | Against each pull request's preview (template v0.2.0), and again on TEST at the release gate (v0.3.0) |
| Release evidence (such as `capture`) | A deployed release candidate | The release gate (v0.3.0) |
| Smoke | The environment just deployed | After each deploy to DEV, TEST and PROD, never before a merge; a pre-merge "sanity" copy of the smoke tests goes |

## A live web app's switch order

A web app already deploying from an old CI has pull requests merging into `develop`, required checks the old
workflows post, and deploy and rollback workflows that must keep working until their replacements exist. No
step below may leave a pull request unable to merge, or the app unable to deploy to DEV, deploy to PROD or
roll back. Do the switch between releases, with nothing waiting to go to production.

1. **List the old CI** as in step 1, and also note: each workflow's triggers; which checks each branch
   requires (rulesets and classic protection); each environment's deployment branch policy; and, for every
   workflow, each reusable workflow, action, script, test folder and config it calls. Mark each workflow as
   a check, a DEV deploy, a PROD deploy or rollback, a release or tag maker, or a scheduled job.
2. **Make `main` safe to merge into** (on `develop`, the old way, with the old checks):
   - Each workflow that deploys PROD or rolls back on a push to `main` starts only by hand
     (`workflow_dispatch`), still waiting for Shyden's approval in its environment. Until the template's
     release workflow (v0.3.0) adds a tag policy to the PROD environments, it is dispatched from `main`,
     which the old environments allow.
   - Each workflow that makes a tag or a GitHub Release on a push to `main` becomes `workflow_dispatch`
     only, or is removed: from step 5 every ticket's merge lands on `main`, and a release is cut only when
     Shyden asks for one.
   - Each workflow that deploys DEV on a push to `develop` adds `main` to its branches, and its gate
     must still pass for a push to `main`:
     - A gate that names `develop` as the pull requests' base is pointed at `main` here. The old required
       checks it names change to the new ones in step 3's checks pull request, which removes the old
       ones. A gate is not simply deleted: a deploy job that needs the gate would then be skipped on
       every push.
     - A gate step that judges `develop`'s own history (such as refusing a merge commit that brings
       nothing from `main`) runs only for `develop` (`if: github.ref_name == 'develop'`): the last move
       of `develop` to `main` is exactly such a merge commit on `main`.
   - Then Shyden moves `develop` to `main` the old way, one last time; `develop` and `main` must then hold
     the same tree.
   - GitHub blocks `pull_request_target` by default in public repositories since 2026-12-02, unless an
     Actions event policy allows it ([GitHub changelog](https://blog.github.com/changelog/2026-12-02-github-actions-will-block-pull-request-target-by-default-in-affected-public-repo/)):
     such a run ends `startup_failure` and its check never posts. So when `main` requires a check from an
     old `pull_request_target` workflow (an old release-cut check, for one), the session measures by hand
     every condition that check stood for and writes them on the move's pull request, and Shyden
     removes that check from `main`'s required checks before the move. The template uses no `pull_request_target`
     and retires the old workflow, so the trigger is not allowed again: GitHub names it among the most
     exploited workflow weaknesses.
3. **Open the checks pull request against `main`**, and do not merge it yet. It holds steps 1 to 3 for the
   checks only: the old check workflows, their scripts, tests and git hooks removed; the template's
   pull-request checks, workflow checks, Dependabot and local hook copied in; `gh actions-lock` run.
   - It keeps every DEV deploy, PROD deploy, rollback and scheduled workflow, and everything they call: a
     reusable workflow (an old check workflow included, which keeps only its `workflow_call` trigger),
     actions, scripts, test folders and configs. These go in step 7, with the workflow that calls them.
     The one change to them here: the DEV gate's required checks become the new ones (step 2). They are
     exactly the checks step 4 makes `main` require, each written as GitHub names its check run (the
     job's name, a matrix job's expanded), so the gate and the ruleset never disagree.
   - A pull request runs the workflows on its own branch, so its new checks run on it while the old
     required ones never report. A check that runs from `main`'s copy (`pull_request_target`) still posts
     its old result, red included, until step 5 removes it; once step 4 has removed the old protection, it
     blocks nothing. Make the new checks green before step 4.
4. **Shyden runs `repo-setup.ts`** (step 5) with the new checks, and deletes any classic protection.
   `main` now requires the new checks, squash only, and `develop` has no ruleset. Then, in the same sitting:
   make `main` the default branch, move every open pull request to it (`gh pr edit <n> --base main`), and
   delete `develop` once `git diff origin/develop origin/main` is empty. Until step 5 merges, only the checks
   pull request can merge: the others wait for checks that exist only on its branch.
5. **Merge the checks pull request.** Every later pull request targets `main`, runs the new checks, and
   merges by squash; each merge deploys DEV through the old DEV workflow. Check that the first merge did
   deploy DEV before going on.
6. **Scheduled jobs** as in step 4, one pull request.
7. **Each old deploy or rollback workflow goes only in the pull request that adds its replacement**,
   together with everything step 3 kept for it: the preview and DEV workflows replace the old DEV deploy
   (template v0.2.0); the release, TEST, PROD and rollback workflows replace the old release, PROD deploy
   and rollback (v0.3.0). Until then the old ones stay.

A project whose `main` still moves by merge commit from `develop` keeps that ruleset until step 4: switching
`main` to squash only earlier would refuse its own step 2.

## Session tools

Three scripts a project's session runs from the laptop, where `gh` acts as the project's App (the CI
design: no CI job holds the App's key). Copy them with the rest of `scripts/` (shyden-labs/repo-template#317).

| Script | When | What it does |
| --- | --- | --- |
| `node scripts/dependabot-update.ts <owner/repo>` | Whenever a Dependabot pull request is behind `main` | Brings each one up to date with `gh pr update-branch`, which starts its checks again; an update by a CI job's own token would start none. |
| `node scripts/release-notes.ts <owner/repo> <vX.Y.Z tag>` | Before a candidate goes to PROD, in the project's checkout with its tags fetched | Prints a draft: the Story line of every ticket the commits name since the last release that went live, then the tickets with none. The session rewrites it in the product's public voice and checks it before PROD; the draft is never published as printed. |
| `node scripts/device-signoff.ts <owner/repo> <vX.Y.Z tag> --devices "<device>, ..."` | Only once Shyden has signed off the full real-device run | Posts a success status named `release / device-sign-off` on the tag's commit, the context the PROD gate reads, and reads it back: it fails unless the newest one is a success an App posted. |

## The script contract

The template's workflows call these npm scripts, and each project provides every one. The release scripts
are given their environment's name as their one argument (`test` or `prod`), since TEST and PROD run the
same scripts. A test
(`tests/unit/script-contract.test.ts`) fails if a workflow calls a script this table does not name.

Each script is defined by what it must catch, not by the tool. The template's own command is one way to
meet it; a framework's own checker meets it where the template's tool cannot see the framework's files
(for example, `astro check` for an Astro project's type errors).

| Script | Called by | What it must catch | The template's command |
| --- | --- | --- | --- |
| `build` | `checks.yml` | Anything that stops the project building, and every build warning. | `tsc --noEmit -p .` (the template builds nothing else) |
| `format:check` | `checks.yml` | Every unformatted file Prettier can read, framework files included through its plugin. | `prettier --check .` |
| `lint` | `checks.yml` | Every lint finding in every source file, framework files included; no warning allowed. | `eslint --max-warnings 0 .` |
| `typecheck` | `checks.yml` | Every type error in every source file the project ships, framework files included. | `tsc --noEmit -p . && tsc --noEmit -p tests/fixtures/ci` (the browser-test stand-ins are their own project, with DOM types) |
| `test:coverage` | `checks.yml` | Every failing unit test, and coverage under the project's one overall threshold; it writes `coverage/lcov.info`. | `vitest run --config vitest.unit.config.ts --coverage.enabled` |
| `test:integration` | `checks.yml` | Every failing integration test: tests that start real processes or local servers, with nothing outside the runner. | `vitest run --config vitest.integration.config.ts` |
| `test:visual` | `visual.yml` | Every page that no longer matches its committed baseline, compared in the Playwright image of the project's locked `@playwright/test`. `--update-snapshots=all` must rewrite them (visual-capture.yml passes it). | `playwright test` over the project's visual suite |
| `workflow-lint` | `workflow-lint.yml` | Every finding from GitHub's workflow checker, shellcheck and zizmor, and a stale lockfile. | `node scripts/workflow-lint/build.ts && node scripts/workflow-lint/dist/lint.mjs`, copied as is. |
| `release:build` | `release-web.yml` (through `build-release.yml`) | Builds the release once into `release/build.tgz`, the one file TEST and PROD deploy unchanged; for a Worker, the bundled output. | None: repo-template has no site. |
| `db:bookmark` | `release-web.yml`, `promote-web.yml` | Saves a point to restore the given environment's data to, printing it on its last line (for D1, `cf d1 time-travel get-bookmark <database-id>`). | None: repo-template has no site. |
| `db:migrate` | `release-web.yml`, `promote-web.yml` | Migrates the given environment's data before the build goes live (for D1, `cf d1 migrations apply <database-id>`). | None: repo-template has no site. |
| `db:restore` | `release-web.yml`, `promote-web.yml` | Restores the given environment's data to `$BOOKMARK` after a failed migration (for D1, `cf d1 time-travel restore <database-id> --bookmark "$BOOKMARK" --force`). | None: repo-template has no site. |
| `deploy:release` | `release-web.yml`, `promote-web.yml` | Deploys the build at `$BUILD` unchanged to the given environment (for a Worker, `cf deploy --prebuilt`). | None: repo-template has no site. |
| `db:seed` | `release-web.yml`, `promote-web.yml` | Seeds TEST's data after its deploy. | None: repo-template has no site. |
| `test:smoke` | `release-web.yml`, `promote-web.yml` | A few fast checks that the environment just deployed is healthy. | None: repo-template has no site. |
| `test:suites` | `release-web.yml`, `promote-web.yml` | Every failing end-to-end and integration test, run against TEST. | None: repo-template has no site. |
