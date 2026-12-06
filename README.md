# Shyden Labs repo template

**Progress page:** none for repo-template itself. A new project replaces
this line with a link to its own progress page (a Claude artifact, also
listed in `~/.claude/progress-pages.json`) when it is created
(shyden-labs/repo-template#198).

A starter kit: a new Shyden Labs repository starts with CI and repository
settings already in place, and nothing it doesn't need on day one (shyden-labs/repo-template#149).

**How a ticket reaches production:** [docs/release-process.md](docs/release-process.md), the one release process every project follows (shyden-labs/repo-template#231).

## What is here

| File | What it does |
| --- | --- |
| `.github/workflows/ci.yml` | On every pull request and every push to `develop`: install, `scripts/npm-audit.ts` (any known vulnerability fails, except an advisory excepted by name until its expiry, shyden-labs/repo-template#200), typecheck, lint, format check and unit tests (`build-and-test`), then coverage as one overall threshold over the TypeScript under `scripts/` (`coverage`). Its first step fails unless the default branch is `develop`. |
| `.github/dependabot.yml` | Version updates for npm, GitHub Actions and the Node pin, each targeting `develop`. |
| `docker/node/Dockerfile` | CI's one exact Node version (`FROM node:<major>.<minor>.<patch>`), bumped by Dependabot as a pull request of its own (shyden-labs/repo-template#143). |
| `scripts/npm-ci.ts` | Every workflow installs through it: `npm ci` that fails on any warning npm prints, naming each line (shyden-labs/repo-template#140), and streams its output as it arrives, one `npm http` line per finished download, so a stalled install names its last download (shyden-labs/repo-template#276). |
| `.github/workflows/sonarcloud.yml`, `scripts/sonar-verdict.ts`, `docs/sonarcloud.md` | A reusable SonarCloud scan whose quality gate blocks the pull request. A push to `develop` whose scan analysed no source files fails, so the gate never passes on nothing. |
| `.github/workflows/check-release-cut.yml`, `scripts/release-cut.ts`, `docs/release-cut.md` | Proves each pull request into `main` lands exactly a release cut CI tested. |
| `.github/workflows/deploy-dev.yml` | The dev deploy stub: every merge into `develop` deploys to dev, then runs the smoke; every pull request rehearses both. |
| `.github/workflows/deploy-prod.yml`, `scripts/prod-gate.ts`, `scripts/promote.ts`, `release-checks.json` | The production deploy, started by hand with a tag: it fails naming each missing or red check on the tag, waits for Shyden's approval in `production`, then fast-forwards `main` to the tag and marks its release latest; every pull request rehearses it. |
| `.github/workflows/deploy-test.yml` | The TEST deploy stub: a `vX.Y.Z` tag on a `develop` commit deploys to TEST and publishes a pre-release with both change logs; every pull request rehearses it. |
| `.github/workflows/smoke.yml`, `scripts/smoke*.ts`, `smoke-checks.json` | The after-deploy smoke: a few fast checks that the environment just deployed is healthy ("After each deploy" below; shyden-labs/repo-template#243). |
| `scripts/branch-rules-setup.ts` | Sets the `develop` (squash, and the merge commit that brings `main` in) and `main` (merge commit only) rulesets, head-branch deletion, rebase merging off and opens the `dev` environment to every branch (any branch may deploy to dev), and reads each back. |
| `scripts/board-*.ts`, `scripts/file-story.ts`, `.github/ISSUE_TEMPLATE/story.yml`, `docs/project-board.md` | The project board: filing stories, Estimate and Priority fields, the next ticket, progress, and orphaned In Progress tickets. |
| `scripts/dev-pass/*.ts`, `docs/dev-pass.md` | The DEV pass: a signed pass checked at each product's `dev.` door, minted by one sign-in behind Cloudflare Access, so no build holds a shared secret (shyden-labs/repo-template#207). |
| `tests/unit/supply-chain.test.ts` | Actions pinned to SHAs, Dependabot covering every ecosystem and targeting `develop`, Node read from the Dockerfile. |
| `tests/unit/licences.test.ts`, `tests/unit/licences.ts` | Every package in `package-lock.json` has a licence the global rule accepts: permissive if shipped, LGPL or MPL also allowed for build and test tools, GPL, AGPL, SSPL and unknown refused (shyden-labs/repo-template#169). |
| `tsconfig.json`, `eslint.config.js`, `.prettierrc.json`, `.githooks/pre-push`, `docs/static-checks.md` | Strict typecheck, lint and format, in CI and before every push; the hook waits its turn in the machine-wide queue first ([docs/static-checks.md](docs/static-checks.md)). |
| `LICENSE`, `NOTICE` | Apache-2.0, the ASF's text verbatim in `LICENSE`; the copyright line in `NOTICE`, as the ASF advises (shyden-labs/repo-template#147). |

## The rules

1. **Pin actions to full commit SHAs**, with a trailing `# vX.Y.Z` comment so a Dependabot bump is reviewable.
2. **Dependabot covers every ecosystem and `github-actions`, targeting `develop`.**
3. **`develop` is the default branch**, because GitHub opens Dependabot security fixes against the default branch only.
4. **Warnings are build failures**: a vite or node warning fails the unit run.
5. **A unit test runs in under 1 s and starts no process and opens no connection** (`tests/setup/unit-refusal.ts`).
6. **Comments and docs cite issues in full**, as `owner/repo#N`, never a bare `#N` (`tests/unit/issue-refs.test.ts`; shyden-labs/repo-template#146). A repository made from this template copies every file, so a template reference such as `shyden-labs/repo-template#115` keeps pointing at the template's issue, and the new repository cites its own issues the same way. Test titles and messages are strings and are left as they are.
7. **CI caches every download, and still takes a newer version** (shyden-labs/repo-template#224): each file a job downloads from outside GitHub's own caches (a runtime, a browser, a scanner, OS packages, tool binaries) goes through `actions/cache`, and package managers use their own cache (`setup-node` `cache: 'npm'`). The cache never blocks a newer version: its key names the exact version a pin or Dependabot moves (Node, keyed on `docker/node/Dockerfile`), or it is restored by prefix while the tool still asks its source for the latest. Each download step has its own `timeout-minutes`, so a stall fails on the step that names what it was fetching. **A job holding a secret or a write permission restores nothing from the cache**: a key is a name, not a lock, so a job that installs dependencies could plant a binary under any key, to run beside the token (here the Sonar scan and the release-cut judge download fresh). A job's `container:` image is pulled before any step, so it stays pinned by digest and Dependabot-bumped instead (`tests/unit/ci-download-cache.test.ts`).

## After each deploy

The smoke runs after a deploy has finished, never before a merge, to prove the environment just deployed is healthy (Shyden, 2026-11-30). Pre-merge suites are called end-to-end, journey or integration, never smoke, and a test fails if any workflow job, package script, script or git hook outside the smoke uses the word.

- **When it runs.** `deploy-dev.yml` calls `.github/workflows/smoke.yml` as its last job, `smoke-dev`, with the address the deploy step wrote. A failed smoke fails the deploy run, naming each check that broke and what it got. `deploy-test.yml` calls the same workflow as its job `smoke-test`, with no pass, and makes the pre-release only when it passes. `deploy-prod.yml` runs the same checks as steps of its deploy job, after the deploy and before `main` moves, so a failed smoke leaves `main` where it was and asks for no second approval. Its packages run in a throwaway container that cannot change the checkout, and the App token that moves `main` is made only after the smoke passes. A pull request's deploy rehearsal runs it against `tests/fixtures/smoke-site`, served on 127.0.0.1, so the step's own lines run on the pull request's commit.
- **What it checks.** The project lists a few fast checks in `smoke-checks.json`: `ceilingSeconds` (1 to 300) and `checks`, each with a unique `name` and a `path` starting with one `/`. The kinds are `page` (the page answers 200 and holds `marker`), `signin` (the same, and it holds a sign-in form) and `ready` (in headless Chromium, the element with `role` and accessible name `label` comes to read `text`, such as ShyDesk's support status line reading its ready text). A `ready` check can instead name a CSS `selector` (with no `role`, `label` or `text`): it passes once a matching element is on the page, and a failure lists the `data-state` of every element that has one. For another product's embedded piece, use the `selector` form with the hook that product promises, which stays the same in every language: for ShyDesk's support piece that is `shydesk-support[data-state="ready"]` (shyden-labs/shydesk#339). All checks run at once under one ceiling, with no retry, and no redirect is followed. The file ships with no checks, so the smoke fails until the project declares them, as the deploy step does. The `ready` check imports Chromium from the `playwright` package, which `package.json` declares; a project that copies the smoke declares `playwright` too, even if it already has `@playwright/test`.
- **DEV doors.** The deploy says whether its address sits behind a DEV door: `smoke.yml`'s `dev-door` input, which `deploy-dev.yml` sets true on a real deploy and false on the rehearsal; the host name is never read for it, so a door on any host works. Behind a door the smoke first swaps the `dev` environment's Access service token (secrets `DEV_PASS_CLIENT_ID` and `DEV_PASS_CLIENT_SECRET`, variable `DEV_PASS_SIGNIN`) for a 1-hour machine pass for that host alone (`scripts/smoke-pass.ts`, [docs/dev-pass.md](docs/dev-pass.md)), before anything is installed. The pass is masked, sent as `X-Dev-Pass` to that host only, and set in the browser as a `__Host-devpass` cookie for that host only. It is never printed.

## Using it

1. `gh repo create <name> --public --template shyden-labs/repo-template`. A repo carrying game, art or learning content adds its own content licence.
2. Create `develop` and make it the default branch before Dependabot first runs. CI fails until this is done.
3. Set up SonarCloud as `docs/sonarcloud.md` describes (CI fails until `SONAR_TOKEN` is set). Then, as the operator, set the branch rules: `node scripts/branch-rules-setup.ts <owner/repo> build-and-test coverage "sonarcloud / sonarcloud"`, and add any check the project adds later.
4. Add the ecosystems your repo uses to `.github/dependabot.yml`, and enable Dependabot alerts and security updates.
5. `npm ci && npm run test:unit`.
6. Set up the project board as `docs/project-board.md` describes.
7. Fill in `.github/workflows/deploy-dev.yml` with your own dev deploy, writing `address=<the https address it deployed>` to `$GITHUB_OUTPUT`, and declare its checks in `smoke-checks.json` ("After each deploy" below). If your DEV has no DEV door yet, set `smoke-dev`'s `dev-door` to `false` until the door lands. A repo that hosts nothing deletes `deploy-dev.yml`, `smoke.yml`, `smoke-checks.json`, `scripts/smoke*.ts` and their tests (`tests/unit/deploy-dev.test.ts`, `tests/unit/smoke*.test.ts`, `tests/fixtures/smoke-site`). In the `production` environment, make ShydenMcM the only required reviewer, let only `main` deploy to it, and set the App's client id as the variable `APP_CLIENT_ID` and its private key as the secret `APP_PRIVATE_KEY`. List every check a release needs in `release-checks.json`, adding your end-to-end (`e2e-test`) and device (`devices`) checks.
7. Fill in `.github/workflows/deploy-dev.yml` with your own dev deploy, writing `address=<the https address it deployed>` to `$GITHUB_OUTPUT`, and declare its checks in `smoke-checks.json` ("After each deploy" below). If your DEV has no DEV door yet, set `smoke-dev`'s `dev-door` to `false` until the door lands. Fill in `deploy-test.yml`'s `Deploy to test` step with your own TEST deploy of the tagged commit, deployed as production deploys it, to TEST's own database. A repo that hosts nothing deletes `deploy-dev.yml`, `deploy-test.yml`, `smoke.yml`, `smoke-checks.json`, `scripts/smoke*.ts` and their tests (`tests/unit/deploy-dev.test.ts`, `tests/unit/deploy-test-workflow.test.ts`, `tests/unit/smoke*.test.ts`, `tests/fixtures/smoke-site`).
8. Turn on SonarCloud as `docs/sonarcloud.md` describes.
