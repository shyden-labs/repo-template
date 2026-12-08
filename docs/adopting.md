# Adopting the template's CI

How a project switches to repo-template's CI, step by step (shyden-labs/repo-template#314). Each project
copies the template's files into its own repository; nothing in the copy calls repo-template afterwards. The
design is `docs/superpowers/specs/2026-12-07-ci-and-environments-design.md`; this guide is the order of work.

Every step below is one pull request on a ticket branch, made with `git switch -c` in the project's own
checkout. Each pull request names the template release it copies from, such as `v0.2.0`.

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
node scripts/repo-setup.ts <owner/repo> --kind starter|web --check <context>=<app id> ...
```

- `--kind web` for a web app, which creates the `dev`, `test` and `prod` environments; `--kind starter` for
  a repository that deploys nothing.
- One `--check` per required check, each with the id of the app that posts it (GitHub Actions 15368,
  Codecov 254, SonarCloud 12526).
- It reads everything back and fails naming what falls short, including any environment outside its kind.
  It never deletes an environment.
- The "Require lockfile" Actions policy has no API: add it by hand in Settings, Actions, Policies.

## The script contract

The template's workflows call these npm scripts, and each project provides every one. A test
(`tests/unit/script-contract.test.ts`) fails if a workflow calls a script this table does not name.

Each script is defined by what it must catch, not by the tool. The template's own command is one way to
meet it; a framework's own checker meets it where the template's tool cannot see the framework's files
(for example, `astro check` for an Astro project's type errors).

| Script | Called by | What it must catch | The template's command |
| --- | --- | --- | --- |
| `build` | `checks.yml` | Anything that stops the project building, and every build warning. | `tsc --noEmit -p .` (the template builds nothing else) |
| `format:check` | `checks.yml` | Every unformatted file Prettier can read, framework files included through its plugin. | `prettier --check .` |
| `lint` | `checks.yml` | Every lint finding in every source file, framework files included; no warning allowed. | `eslint --max-warnings 0 .` |
| `typecheck` | `checks.yml` | Every type error in every source file the project ships, framework files included. | `tsc --noEmit -p .` |
| `test:coverage` | `checks.yml` | Every failing unit test, and coverage under the project's one overall threshold; it writes `coverage/lcov.info`. | `vitest run --config vitest.unit.config.ts --coverage.enabled` |
| `workflow-lint` | `workflow-lint.yml` | Every finding from GitHub's workflow checker, shellcheck and zizmor, and a stale lockfile. | `node scripts/workflow-lint/build.ts && node scripts/workflow-lint/dist/lint.mjs`, copied as is. |
