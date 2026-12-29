# Adopting the template's CI

How a project switches to repo-template's CI, step by step (shyden-labs/repo-template#314). Each project
calls the template's workflows at a release, and Dependabot moves it to each new release
(shyden-labs/repo-template#361). The
design is `docs/superpowers/specs/2026-12-07-ci-and-environments-design.md`; this guide is the order of work.

Every step below is one pull request on a ticket branch, made with `git switch -c` in the project's own
checkout. Each pull request names the template release it calls, such as `v0.4.0`.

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

## 2. Call the template's workflows

A project keeps only its **entry** workflows, the files that start runs (`pull-request.yml`, `release-web.yml`,
`promote-web.yml`, `release-extension.yml`, `promote-extension.yml`, `daily.yml`, `visual-capture.yml`, as its kind needs). Every job in them calls the
template's workflows from repo-template itself, at one release.
No template script and no called workflow is copied: each called workflow finds the template's scripts through the `template-root` action, at the called
commit (shyden-labs/repo-template#361).

GitHub's lockfile documentation: "It doesn't pin calls to reusable workflows (`jobs.<job_id>.uses`).
To pin a reusable workflow, reference it by its full commit SHA." So a call reads:

```yaml
    uses: shyden-labs/repo-template/.github/workflows/checks.yml@<40-hex SHA> # v0.4.0
```

and an entry file's script step finds the template the same way, through the action, by its release tag
(the project's own `actions.lock` records it):

```yaml
      - uses: shyden-labs/repo-template/.github/actions/template-root@v0.4.0
```

To make the entry files from the release named in the pull request:

```sh
tag=v0.4.0
sha="$(gh api repos/shyden-labs/repo-template/commits/$tag --jq .sha)"
for f in pull-request.yml release-web.yml promote-web.yml release-extension.yml promote-extension.yml daily.yml visual-capture.yml; do
  gh api "repos/shyden-labs/repo-template/contents/.github/workflows/$f?ref=$tag" --jq .content | base64 --decode |
    sed -e "s#uses: \$/.github/workflows/\([a-z-]*\.yml\)#uses: shyden-labs/repo-template/.github/workflows/\1@$sha \# $tag#" \
        -e "s#uses: \$/.github/actions/\([a-z-]*\)#uses: shyden-labs/repo-template/.github/actions/\1@$tag#" \
    > ".github/workflows/$f"
done
```

Then, by hand:

1. Delete the files the project's kind does not need (a starter keeps `pull-request.yml` and `daily.yml`; a browser
   extension releases with `release-extension.yml` and `promote-extension.yml`, not the two `-web` files). When the
   package is not at the repository's root, add `working-directory: <folder>` to the `with:` of every call that takes it.
2. In `pull-request.yml`, delete the `self-test` job (the template's own proof) and set SonarCloud's project
   key and source folders. Keep the `concurrency` setting on its `checks` job: a push cancels the checks still running on the
   pull request's older commits, and a title edit cancels none. Put it on no job that deploys, such as `preview`
   (shyden-labs/repo-template#432). Keep the file's `push: branches: [main]` trigger too: a cache saved by a pull request
   can be restored only by that pull request's own re-runs, and every run restores what `main` saved (GitHub Docs,
   "Dependency caching"), so the checks on each merge are what make the next pull request's browsers, scanner and
   packages warm (shyden-labs/repo-template#522). A job that only means something on a pull request, as `preview`,
   keeps an `if:` that is false on a push (its `github.event.pull_request.head.repo.full_name` check already is).
3. Copy `.github/dependabot.yml` and list the project's own ecosystems. Its `package-ecosystem: github-actions`
   entry is what keeps the template current: Dependabot reads each call's SHA and version comment,
   and Dependabot opens a pull request when the template releases. `dependabot-automerge.yml` merges a patch or minor bump once every
   required check is green (Shyden, 2026-12-18: every green template bump, 0.x included). Keep the entry's
   `cooldown.exclude` and its `repo-template` group: without the first, a template release waits 7 days like
   anyone else's, and without the second a minor release opens a pull request for each workflow called
   (shyden-labs/repo-template#413).
4. Settle every package that has an install script, under `allowScripts` in the root `package.json`. npm skips the
   script of any package not listed there and warns about it, and `npm-ci.ts` fails an install on any warning
   (shyden-labs/repo-template#410). `npm install-scripts ls` lists the undecided ones. Refuse each with
   `npm install-scripts deny <package>` (a `false` entry) unless the project breaks without its script; then read
   the script and use `npm install-scripts approve <package>`, which allows only the version installed. npm's own
   description: docs.npmjs.com/cli/commands/npm-install-scripts. repo-template denies all of its own.
5. Copy `docker/node/Dockerfile` (the one exact Node version CI reads, the project's own) and, for a web app,
   `workers/front-door/` (an npm workspace: add `workers/front-door` to `package.json`'s `workspaces`).
6. Run `gh actions-lock`: the "Require lockfile" policy refuses to start any workflow missing from
   `.github/workflows/actions.lock`. A call to a reusable workflow is not in it (repo-template's own lockfile
   covers what runs inside), so a Dependabot bump of the template leaves the lockfile as it is.

A project that copied the template's files before calling them deletes those copies in the same pull request:
every called workflow, `scripts/npm-ci.ts`, `pr-title.ts`, `release-gate.ts`,
`release-publish.ts`, `run-jobs.ts`, `playwright-image.ts`, `device-signoff.ts` and `scripts/workflow-lint/`,
with the devDependencies only they used (`@actions/languageservice`, `vscode-languageserver-textdocument`,
`esbuild` and `yaml`, unless the project uses them itself).

The only scripts a project still copies are the ones a session runs by hand on the laptop: `repo-setup.ts`
(step 5) and the [session tools](#session-tools), with the `cli.ts` and `tools.ts` they import.

### An advisory with no usable fix

`checks / verify` audits the whole installed tree and fails on every advisory of level low or above. When an
advisory has no fix the project can take (its only fix breaks another package, say), it may be let through for a
while by `audit-exceptions.json` in the project's folder (shyden-labs/repo-template#464):

```json
{
  "exceptions": [
    {
      "advisory": "GHSA-xxxx-xxxx-xxxx",
      "package": "domutils",
      "expires": "2027-02-01",
      "ticket": "owner/repo#N",
      "why": "Development only; its one fix breaks cheerio-select 2.1.0, the newest."
    }
  ]
}
```

Shyden approves each exception, and its ticket records that and the reason. An exception covers that advisory in
that package only, and only before `expires`, the first day it no longer holds: from then the audit fails, naming
it and its ticket. An exception that matches no advisory any more fails too, so it is removed once the fix lands.

Two things the first switch tripped on (playwright-devices, 2026-12-18):

- `pr-title` fails a pull request whose title has no Conventional Commits prefix (`feat:`, `fix:`, `docs:`, …).
- `dependabot-automerge / automerge` is skipped on every pull request that is not Dependabot's, so a session's
  merge hook that refuses a skipped check needs Shyden's approval for that check by name.
- When GitHub answers its merge request with an error, `dependabot-automerge / automerge` reads the pull request back:
  it passes with a notice if auto-merge is on, and fails naming the error if it is off. It never asks twice
  (shyden-labs/repo-template#526).

### A web project's previews and DEV

Each pull request gets its own DEV: a Cloudflare Workers Preview `t<n>` of the Worker `<product>-dev`, with its own D1
database `<product>-dev-t<n>`, at `https://<n>-dev.<domain>` through the front door. `<n>` is the ticket the title
names. Two open pull requests cannot share a ticket, and at most 8 previews exist at once (Cloudflare's free plan
allows 10 D1 databases; DEV and TEST hold two). In `pull-request.yml`, beside `checks`:

```yaml
jobs:
  preview:
    needs: checks
    # A fork's pull request is given no secrets, so it gets no preview.
    if: ${{ github.event.pull_request.head.repo.full_name == github.repository }}
    permissions:
      contents: read
      pull-requests: read
    uses: shyden-labs/repo-template/.github/workflows/deploy-preview.yml@<40-hex SHA> # <tag>
    with:
      product: example
      domain: example.com
      migrate-command: npm run db:migrate -- preview
      seed-command: npm run db:seed -- preview
      deploy-command: npm run deploy:preview
      smoke-command: npm run test:smoke -- preview
      suites-command: npm run test:suites -- preview
    secrets:
      CLOUDFLARE_API_TOKEN: ${{ secrets.CLOUDFLARE_API_TOKEN }}
      CLOUDFLARE_ACCOUNT_ID: ${{ secrets.CLOUDFLARE_ACCOUNT_ID }}
      ACCESS_CLIENT_ID: ${{ secrets.ACCESS_CLIENT_ID }}
      ACCESS_CLIENT_SECRET: ${{ secrets.ACCESS_CLIENT_SECRET }}
```

The migrate, seed and deploy commands read `PREVIEW_NAME`, `DATABASE_NAME` and `DATABASE_ID`; the smoke and the suites
read `BASE_URL`, and sign in to Cloudflare Access with `ACCESS_CLIENT_ID` and `ACCESS_CLIENT_SECRET`.

The sweep removes every preview that no open pull request names. Call it when a pull request closes, from a new file,
`preview-closed.yml`:

```yaml
name: preview-closed
on:
  pull_request:
    types: [closed]
permissions: {}
jobs:
  sweep:
    if: ${{ github.event.pull_request.head.repo.full_name == github.repository }}
    permissions:
      contents: read
      pull-requests: read
    uses: shyden-labs/repo-template/.github/workflows/sweep-previews.yml@<40-hex SHA> # <tag>
    with:
      product: example
    secrets:
      CLOUDFLARE_API_TOKEN: ${{ secrets.CLOUDFLARE_API_TOKEN }}
      CLOUDFLARE_ACCOUNT_ID: ${{ secrets.CLOUDFLARE_ACCOUNT_ID }}
```

and every day from `daily.yml`, for what a changed title or a failed run left behind, with its heartbeat (step 4):

```yaml
jobs:
  sweep:
    permissions:
      contents: read
      pull-requests: read
    uses: shyden-labs/repo-template/.github/workflows/sweep-previews.yml@<40-hex SHA> # <tag>
    with:
      product: example
    secrets:
      CLOUDFLARE_API_TOKEN: ${{ secrets.CLOUDFLARE_API_TOKEN }}
      CLOUDFLARE_ACCOUNT_ID: ${{ secrets.CLOUDFLARE_ACCOUNT_ID }}
  sweep-heartbeat:
    needs: sweep
    if: ${{ !cancelled() }}
    permissions: {}
    runs-on: ubuntu-26.04
    timeout-minutes: 5
    steps:
      - uses: shyden-labs/repo-template/.github/actions/heartbeat@<tag>
        with:
          ping-url: ${{ secrets.HEALTHCHECK_SWEEP_URL }}
          status: ${{ needs.sweep.result == 'success' && 'success' || 'fail' }}
```

DEV main deploys on every merge, from a new file, `dev.yml`. The front door deploys by hand from a release tag, through
`prod`, which waits for Shyden's approval, from `front-door.yml`:

```yaml
name: dev
on:
  push:
    branches: [main]
permissions: {}
jobs:
  dev:
    permissions:
      contents: read
    uses: shyden-labs/repo-template/.github/workflows/deploy-worker.yml@<40-hex SHA> # <tag>
    with:
      environment: dev
      migrate-command: npm run db:migrate -- dev
      deploy-command: npm run deploy:dev
      smoke-command: npm run test:smoke -- dev
    secrets:
      CLOUDFLARE_API_TOKEN: ${{ secrets.CLOUDFLARE_API_TOKEN }}
      CLOUDFLARE_ACCOUNT_ID: ${{ secrets.CLOUDFLARE_ACCOUNT_ID }}
      ACCESS_CLIENT_ID: ${{ secrets.ACCESS_CLIENT_ID }}
      ACCESS_CLIENT_SECRET: ${{ secrets.ACCESS_CLIENT_SECRET }}
```

```yaml
name: front-door
on:
  workflow_dispatch:
permissions: {}
jobs:
  front-door:
    permissions:
      contents: read
    uses: shyden-labs/repo-template/.github/workflows/deploy-worker.yml@<40-hex SHA> # <tag>
    with:
      environment: prod
      deploy-command: cd workers/front-door && ../../node_modules/.bin/cf deploy
      smoke-command: npm run test:smoke -- front-door
    secrets:
      CLOUDFLARE_API_TOKEN: ${{ secrets.CLOUDFLARE_API_TOKEN }}
      CLOUDFLARE_ACCOUNT_ID: ${{ secrets.CLOUDFLARE_ACCOUNT_ID }}
```

Dependabot's pull requests get a preview too, named by their own number. GitHub's documentation: "When a Dependabot
event triggers a workflow, the only secrets available to the workflow are Dependabot secrets." So the four DEV secrets
above are also saved as Dependabot secrets, or every Dependabot preview fails.

### A browser extension's store setup

- Keep the TEST and PROD store items under one publisher, as Google's own procedure does: the store allows
  "separate test and production variants of an extension" if you name the variant in the TEST item's title (such as
  BETA), say in its description what it is for and link it to the PROD item
  (developer.chrome.com/docs/webstore/program-policies/spam-faq). Publish the TEST item privately, to trusted testers.
- Accepted limit of one publisher: the store links one service account to a publisher, so the credential a TEST job
  holds reaches the PROD item too. Uploads stay safe (next point), but a rollback needs no signing key, so
  a TEST job could roll the PROD item back without approval. Shyden chose Google's procedure over a second publisher
  (shyden-labs/repo-template#417).
- Give TEST and PROD a different signing key for each store item, each kept as `CWS_SIGNING_KEY` in its own
  environment. With verified uploads on, the store refuses a package not signed with the item's own key, so a TEST
  job cannot upload to PROD.
- The jobs sign in to Google with no stored key, through Workload Identity Federation. Set the provider's attribute
  condition to the two environments alone. Every job with `id-token: write` can ask GitHub for a token, and the pull
  request checks hold it for Codecov, so a condition naming only the repository would let a pull request sign in:

  ```text
  assertion.sub in ['repo:<owner>/<repo>:environment:test', 'repo:<owner>/<repo>:environment:prod']
  ```

- `RELEASE_TAG` holds the tag being deployed in every deploy and smoke command. It is not always the run's own tag:
  a promotion can put a newer candidate back on TEST.

### A library's npm setup

A library's tag entry file is its own `.github/workflows/release-library.yml`: it starts on a `v*` tag, grants
nothing by default, and has one job that calls the template's file at the release, with the permissions that
file's jobs ask for. Dependabot carries every fix to it like any other call. The template's `build-release.yml`
signs the tarball's attestation, and the stage job checks that signer at the called commit
(shyden-labs/repo-template#403). A copy of `release-library.yml` would name a signer that never signs and fail.

```yaml
name: release-library
on:
  push:
    tags: ['v*']
permissions: {}
jobs:
  release:
    permissions:
      contents: read
      checks: read
      statuses: read
      pull-requests: read
      actions: read
      id-token: write
      attestations: write
    uses: shyden-labs/repo-template/.github/workflows/release-library.yml@<40-hex SHA> # v0.4.0
```

Once, before the first release through `release-library.yml`:

1. Set the repository variable `RELEASE_APP_LOGIN` to the project's App, such as `playwright-devices-agent[bot]`.
2. Make `package.json`'s `repository.url` match the GitHub repository exactly; npm compares the two.
3. Shyden adds the trusted publisher in the package's settings on npmjs.com: GitHub Actions, the repository,
   workflow filename `release-library.yml`, no environment, and `npm stage publish` as the only allowed action.
4. Shyden sets the package's publishing access there to require two-factor authentication and disallow tokens.
5. The package builds in `prepack`, such as `"prepack": "npm run build"`. The release packs with `npm pack`, which
   runs only the package's own lifecycle scripts, and `prepack` runs before a tarball is packed
   (docs.npmjs.com/cli/using-npm/scripts). Without it the tarball holds no build, and the stage job refuses any
   tarball missing a file that `main`, `exports` or `bin` names (shyden-labs/repo-template#405).

## 3. ESLint, Prettier, husky and lint-staged

1. Add `@shyden-labs/eslint-config` (on npm from the template's v0.6.0), the template's exact devDependency versions of
   `eslint`, `prettier`, `husky` and `lint-staged`, and the `prepare: husky` script. The package brings `@eslint/js` and
   `typescript-eslint` itself, so the project lists neither.
2. Add the scripts in the contract below that the project does not have yet. Each one fails on any finding
   (ESLint with `--max-warnings 0`).
3. Run `npm run format` once and commit the result on its own, so no later diff mixes formatting with change.
4. Fix every lint finding. A rule is never loosened to make a finding go away, and an exemption is Shyden's
   call, case by case.

### The type checker's strictness

Set the template's strict compiler options before working through the lint findings: `strict`,
`noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `noImplicitOverride`, `noImplicitReturns`,
`noFallthroughCasesInSwitch`, `noUnusedLocals` and `noUnusedParameters` on, and `skipLibCheck` off. The lint rules
assume them: without `noUncheckedIndexedAccess`, `no-unnecessary-condition` calls a real guard on an index lookup
unnecessary, and following it removes the guard. A project with many type errors does this in a pull request of its
own first. A framework's strict preset (Astro's `astro/tsconfigs/strictest`, for one) counts only for the options it
sets: check each one against this list.

### A Worker's types with skipLibCheck off

A Worker's generated types (`.cloudflare/types/index.d.ts`, written by `cf workers types`) and Node's types
(`@types/node`) both declare the web globals, such as `Request`, `Response` and `fetch`. With `skipLibCheck` off, a
project that loads both fails with duplicate declarations (TS2300, TS2451, TS6200). Keep `skipLibCheck` off and keep
the two apart, as below.

**Worker code that uses only standard fetch types, tested in Node.** The Worker declares its own `Env` interface
instead of using the generated one. Its code and its Node tests share a project with Node types and no generated
Workers types; that project leaves out `**/.cloudflare`. A second project, with `types: []`, is the only one that
includes `.cloudflare/types/index.d.ts`, and it checks only the config. The template's front door is the worked
example: `workers/front-door/front-door.ts` declares `FrontDoorEnv`, and the root `tsconfig.json` (`types: ["node"]`)
checks it with `tests/unit/front-door.test.ts`, which imports it; `workers/front-door/tsconfig.worker.json` checks
`cloudflare.config.ts` against the generated types; `tsconfig.json` in that folder references it and
`tsconfig.node.json` (for `vite.config.ts`), as Vite's own template does.

**Worker code that needs Workers-only types** (`DurableObjectNamespace`, `ExecutionContext`, `D1Database` and other
bindings): Node's types cannot describe it, so its tests do not run in Node. Cloudflare's documented route is its
Vitest plugin, `@cloudflare/vitest-plugin`, under which "your Worker code runs in the same context as the test
runner". The tests'
folder has its own `tsconfig.json` whose `types` lists only `@cloudflare/vitest-plugin/types` and whose `include` adds the
generated types, with no `node` entry
([Cloudflare: Write your first test](https://developers.cloudflare.com/workers/testing/vitest-integration/write-your-first-test/)).
A Node test that only names such a type can instead import it: `@cloudflare/workers-types` provides "importable
versions of its types, which are usable with no additional `tsconfig.json` setup", as in
`import type { ExecutionContext } from "@cloudflare/workers-types"` (the package's README, "Importable Types").

**A Node test that reads a cf config.** Cloudflare documents no way to read the resolved config from a Node script
or test: no `cf` command prints it and no function returns it
([Cloudflare: Programmatic configuration](https://developers.cloudflare.com/cf/projects/cloudflare-config/), read
2026-12-29). Importing `cloudflare.config.ts` or `cf/config` from Node pulls in `@cloudflare/config`'s types, which
need the Workers globals. The template's own Node tests read config files as text instead (for one,
`tests/unit/cloudflare-cli.test.ts`), and only the `types: []` project type-checks a config. The template has no
tested pattern for a Node harness that must import `cf/config`.

Importing `cf/config` from a Node project fails with `skipLibCheck` off, and the fix belongs in the package.
`@cloudflare/config`'s declaration files use Workers globals (`Fetcher`, `Rpc`, `Workflow` and others), but its
`package.json` lists only `zod` and its files carry no `/// <reference types>`, so a project with only Node's types
cannot resolve them (63 errors, measured with 1.3.0, and read the same in 1.3.1). TypeScript's publishing guide asks a
package to list "all the declaration packages you depend on" in its `dependencies`
([TypeScript: Publishing](https://www.typescriptlang.org/docs/handbook/declaration-files/publishing.html)). Adding the
Workers types (`@cloudflare/workers-types`) beside Node's gave 111 errors instead, from duplicate web globals. shyden-labs/repo-template#521 tracks a
fix from Cloudflare.

### The lint and format settings

`eslint.config.js` starts from the package and adds the project's own folders to ignore:

```js
import shyden from '@shyden-labs/eslint-config';
import { defineConfig } from 'eslint/config';

export default defineConfig({ ignores: ['coverage/'] }, shyden({ tsconfigRootDir: import.meta.dirname }));
```

`package.json` names the format settings, and the project's own `.prettierrc.json` goes:
`"prettier": "@shyden-labs/eslint-config/prettier"`. Dependabot brings every later change.

A project only adds to the package's settings. It never removes or loosens one of them, and where an option differs, the
package's wins. A project whose old config had
other options reformats once, in step 3's own formatting commit.

A framework (such as Astro) is added one way, the way its plugins document it:

- **ESLint:** after the package's entries, spread the framework plugin's recommended flat config, and add
  one block scoped to the framework's files for any parser options it needs. For Astro, per
  `eslint-plugin-astro`'s README:

  ```js
  import eslintPluginAstro from 'eslint-plugin-astro';
  // after the package's entries, inside defineConfig(...):
  ...eslintPluginAstro.configs.recommended,
  ```

- **Prettier:** a `prettier.config.js` spreads the package's settings, adds the plugin to `plugins` and names its parser in
  `overrides`, as the plugin's README recommends. It replaces the `prettier` key in `package.json`. For Astro, per
  `prettier-plugin-astro`'s README:

  ```js
  import shyden from '@shyden-labs/eslint-config/prettier';

  export default {
    ...shyden,
    plugins: ['prettier-plugin-astro'],
    overrides: [{ files: '*.astro', options: { parser: 'astro' } }],
  };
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

- `--kind web` for a web app or a browser extension, which creates the `dev`, `test` and `prod` environments, none of which lets an admin bypass its rules (it names any environment that does);
  `--kind starter` for a repository that deploys nothing.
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
| Real browsers against a local server | The built site or a preview server on localhost, opened in Playwright's browsers and every branded channel (Chrome, Edge) the suite's config names, all installed by the check | The `browsers` check (`browsers.yml`, `test:browsers`), on every pull request of a project whose lockfile holds `@playwright/test`; browsers come from a cache keyed on the locked version, and a failed or stalled download is tried again, each try limited to 3 minutes. The tests themselves have 17 minutes, so a suite that runs longer is split into shards (Playwright's `--shard`) across calls. Each suite also sets `globalTimeout` to 15 minutes in its Playwright config: the step's limit stops Playwright before it writes its reports, while its own limit ends the run and keeps them (measured on hands-on's CI, shyden-labs/repo-template#500). A browser that needs Apple's own system has [a second call](#real-browsers-on-a-mac) |
| Visual baselines | The built site on localhost, in the pinned Playwright image the baselines were made in | A required check on every pull request; baselines are rewritten only by a by-hand capture workflow in the same image. The template's `visual.yml`, with `visual-capture.yml` to rewrite baselines (shyden-labs/repo-template#333) |
| End-to-end | A deployed environment through real browsers. The template runs `suites-command` as a step of the deploy job, inside the pinned Playwright image `visual.yml` uses, so it has Chromium, Firefox and WebKit; the project's `@playwright/test` must be that image's version, which the job checks first, and the suites see `CI`, `BASE_URL`, `ACCESS_CLIENT_ID` and `ACCESS_CLIENT_SECRET` only (shyden-labs/repo-template#456); splitting it across jobs, with Playwright's merged blob reports, is shyden-labs/repo-template#433 | Against each pull request's preview (`deploy-preview.yml`), and again on TEST at the release gate (`deploy-test.yml`) |
| Release evidence (such as `capture`) | A deployed release candidate | The release gate (v0.3.0) |
| Smoke | The environment just deployed | After each deploy to DEV, TEST and PROD, never before a merge; a pre-merge "sanity" copy of the smoke tests goes |

### Real browsers on a Mac

Playwright's WebKit on Linux is not Safari's engine as Apple ships it: video, for one, goes through other decoders. A
project where that matters calls `browsers.yml` twice, each call with a script naming its own browsers
(shyden-labs/repo-template#442):

```yaml
  browsers:
    permissions:
      contents: read
    uses: shyden-labs/repo-template/.github/workflows/browsers.yml@<template tag>
  browsers-mac:
    permissions:
      contents: read
    uses: shyden-labs/repo-template/.github/workflows/browsers.yml@<template tag>
    with:
      runner: macos-26-intel
      script: test:browsers:webkit
      browsers: webkit
```

```json
"test:browsers": "playwright test --project=chromium --project=chrome --project=firefox --project=msedge",
"test:browsers:webkit": "playwright test --project=webkit"
```

`browsers` names what the call installs, as `playwright install` takes it. Without it the call installs every browser the
one config names, which took ShyDesk's WebKit call about 100 s more (shyden-labs/repo-template#444).

A suite whose Playwright config is not named `playwright.config.*` gives its file as `config`, so a call without
`browsers` can read its channels; a call with `browsers` reads no config (shyden-labs/repo-template#467).

For video, choose the Intel runner: on GitHub's Arm Macs Apple's virtual decoder failed 6 of 614 video shrinks, on Intel
0 of 229 (measured by ShyDesk, shyden-labs/shydesk#420).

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
   and rollback (v0.3.0). Until then the old ones stay. The template's deploy workflows expect Workers: a
   project still on Cloudflare Pages first moves each environment to Workers, as
   [Moving a project from Cloudflare Pages to Workers](pages-to-workers.md) says.

A project whose `main` still moves by merge commit from `develop` keeps that ruleset until step 4: switching
`main` to squash only earlier would refuse its own step 2.

## Session tools

Three scripts a project's session runs from the laptop, where `gh` acts as the project's App (the CI
design: no CI job holds the App's key). Copy them, with `scripts/cli.ts` and `scripts/tools.ts`,
from the release the project calls (shyden-labs/repo-template#317).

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
| `test:browsers` | `browsers.yml` | Every failing test of the real-browser suite against a local server, in every browser and channel its Playwright config names; a channel that cannot be installed fails the check. A suite that needs more than browsers, such as a display, passes `setup-command`, and what that writes to `$GITHUB_ENV` reaches the tests; a failed suite's `test-results/` is kept for 7 days. | `playwright test` |
| `test:visual` | `visual.yml` | Every page that no longer matches its committed baseline, compared in the Playwright image of the project's locked `@playwright/test`. `--update-snapshots=all` must rewrite them (visual-capture.yml passes it). | `playwright test` over the project's visual suite |
| `workflow-lint` | `workflow-lint.yml` | Every finding from GitHub's workflow checker, shellcheck and zizmor, and a stale lockfile. | `node scripts/workflow-lint/build.ts && node scripts/workflow-lint/dist/lint.mjs`, copied as is. |
| `release:build` | `release-web.yml` (through `build-release.yml`) | Builds the release once into `release/build.tgz`, the one file TEST and PROD deploy unchanged; for a Worker, the bundled output. | None: repo-template has no site. |
| `db:bookmark` | `release-web.yml`, `promote-web.yml` | Saves a point to restore the given environment's data to, printing it on its last line (for D1, `cf d1 time-travel get-bookmark <database-id>`). | None: repo-template has no site. |
| `db:migrate` | `release-web.yml`, `promote-web.yml` | Migrates the given environment's data before the build goes live (for D1, `cf d1 migrations apply <database-id>`). | None: repo-template has no site. |
| `db:restore` | `release-web.yml`, `promote-web.yml` | Restores the given environment's data to `$BOOKMARK` after a failed migration (for D1, `cf d1 time-travel restore <database-id> --bookmark "$BOOKMARK" --force`). | None: repo-template has no site. |
| `deploy:release` | `release-web.yml`, `promote-web.yml`, `release-extension.yml`, `promote-extension.yml` | Deploys the build at `$BUILD` unchanged to the given environment (for a Worker, `cf deploy --prebuilt`; for a browser extension, `node "$TEMPLATE_ROOT/scripts/chrome-web-store.ts" upload --item "$CWS_ITEM_ID" --version "${RELEASE_TAG#v}"`). | None: repo-template has no site. |
| `deploy:preview` | `deploy-preview.yml` | Builds and deploys the pull request's preview, bound to its own database (for a Worker, `cf previews deploy --preview-name "$PREVIEW_NAME"`). | None: repo-template has no site. |
| `deploy:dev` | `deploy-worker.yml` | Builds and deploys DEV main (for a Worker, `cf deploy --mode dev`). | None: repo-template has no site. |
| `db:seed` | `release-web.yml`, `promote-web.yml` | Seeds TEST's data after its deploy. Optional: they run it with npm's `--if-present`, so a project with nothing to seed leaves it out (shyden-labs/repo-template#455). | None: repo-template has no site. |
| `test:smoke` | `release-web.yml`, `promote-web.yml`, `release-extension.yml`, `promote-extension.yml` | A few fast checks that the environment just deployed is healthy (for a browser extension, `node "$TEMPLATE_ROOT/scripts/chrome-web-store.ts" status --item "$CWS_ITEM_ID" --version "${RELEASE_TAG#v}"`). | None: repo-template has no site. |
| `test:suites` | `release-web.yml`, `promote-web.yml` | Every failing end-to-end and integration test, run against TEST. | None: repo-template has no site. |
| `rollback:release` | `promote-extension.yml` | Rolls the PROD store item back to `$ROLLBACK_TO` after a failed smoke; a browser extension only (`node "$TEMPLATE_ROOT/scripts/chrome-web-store.ts" rollback --item "$CWS_ITEM_ID" --to "${ROLLBACK_TO#v}" --reason "PROD smoke failed"`). | None: repo-template has no extension. |
