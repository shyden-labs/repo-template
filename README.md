# Shyden Labs repo template

[![Shyden's coding progress](https://progress.shyden.co.uk/card.svg)](https://progress.shyden.co.uk)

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
| `.github/workflows/checks.yml`, `.github/workflows/self-test.yml`, `.github/workflows/pull-request.yml`, `tests/fixtures/ci/` | The pull-request checks (install, build, format, lint, typecheck, unit tests with coverage, Codecov, dependency review, pull request title, SonarCloud), and a self-test that runs them on stand-in projects and fails unless each ends as expected (shyden-labs/repo-template#292). |
| `.github/workflows/workflow-lint.yml`, `scripts/workflow-lint/`, `.github/workflows/actions.lock` | Every workflow and action is checked on every pull request by GitHub's own workflow checker, shellcheck, zizmor and the lockfile check; `actions.lock` (`gh actions-lock`) holds the commit of every action a workflow names by its exact tag (shyden-labs/repo-template#292). |
| `.github/workflows/build-release.yml` | The release build: installs, builds, attests (GitHub artifact attestations) and uploads one release file, built once per tag; each web project's entry workflow publishes it (shyden-labs/repo-template#292). |
| `.github/workflows/token-expiry.yml`, `.github/workflows/daily.yml`, `.github/actions/heartbeat/` | Once a day, fails naming every token whose `<TOKEN>_EXPIRES` variable is within 30 days, and pings its Healthchecks.io check with the outcome, which emails Shyden when a run fails or none arrives (shyden-labs/repo-template#292). |
| `.github/dependabot.yml`, `.github/workflows/dependabot-automerge.yml` | Version updates for npm, GitHub Actions (workflows and local actions) and the Node pin, each to the default branch after a 7-day cooldown; patch and minor updates merge themselves once every check passes. |
| `docker/node/Dockerfile` | CI's one exact Node version (`FROM node:<major>.<minor>.<patch>`), bumped by Dependabot as a pull request of its own (shyden-labs/repo-template#143). |
| `scripts/npm-ci.ts` | Every workflow installs through it: `npm ci` that fails on any warning npm prints, naming each line (shyden-labs/repo-template#140), and streams its output as it arrives, one `npm http` line per finished download, so a stalled install names its last download (shyden-labs/repo-template#276). |
| `docs/adopting.md`, `tests/unit/script-contract.test.ts` | How a project switches to this CI, step by step, and the npm-script contract every project provides; the test fails when a workflow calls a script the contract does not name (shyden-labs/repo-template#314). |
| `scripts/repo-setup.ts` | Sets the `main` and `hotfix/*` rulesets (squash only, strict checks each pinned to the app that posts it, CodeQL, signed commits, no force push, no bypass) and the `release-tags` ruleset (only the project's App creates, moves or deletes a `v*` tag), and deletes every other repository ruleset, squash merging titled by the pull request, auto-merge, merged-branch deletion and immutable releases, secret scanning with push protection, Dependabot alerts and security updates and CodeQL default setup, and for a web app the `dev`, `test` and `prod` environments (`prod` reviewed by ShydenMcM, no admin bypass on any); it reads each back and names any environment outside its kind. |
| `scripts/board-*.ts`, `scripts/file-story.ts`, `.github/ISSUE_TEMPLATE/story.yml`, `docs/project-board.md` | The project board: filing stories, Estimate and Priority fields, the next ticket, progress, and orphaned In Progress tickets. |
| `.github/ISSUE_TEMPLATE/bug.yml` | How a bug is reported: set questions, with screenshots and videos, and no empty issue box; a new project lists its own parts under "Where did it go wrong?" (shyden-labs/repo-template#447). |
| `tsconfig.json`, `eslint.config.js`, `packages/eslint-config/`, `docs/static-checks.md` | Strict typecheck, lint and format, in CI ([docs/static-checks.md](docs/static-checks.md)). |
| `.husky/pre-commit`, `lint-staged` in `package.json` | Before each commit, Prettier formats and ESLint checks the staged files only, waiting its turn in the machine-wide queue ([docs/static-checks.md](docs/static-checks.md)). |
| `LICENSE`, `NOTICE` | Apache-2.0, the ASF's text verbatim in `LICENSE`; the copyright line in `NOTICE`, as the ASF advises (shyden-labs/repo-template#147). |

## The rules

1. **Actions are locked by GitHub's workflow lockfile**: workflows name each action by its exact version tag and `.github/workflows/actions.lock` holds its commit, checked on every pull request; actions in `.github/actions/`, which a lockfile cannot cover, pin full commit SHAs with a trailing `# vX.Y.Z` comment.
2. **Dependabot covers every ecosystem and `github-actions`**, opening each pull request against the default branch.
3. **`main` is the one branch and the default** ([docs/release-process.md](docs/release-process.md)); repo-template itself moves from `develop` to it under shyden-labs/repo-template#292.
4. **Warnings are build failures**: a vite or node warning fails the unit run.
5. **A unit test runs in under 1 s and starts no process and opens no connection** (`tests/setup/unit-refusal.ts`).
6. **Comments and docs cite issues in full**, as `owner/repo#N`, never a bare `#N` (`tests/unit/issue-refs.test.ts`; shyden-labs/repo-template#146). A repository made from this template copies every file, so a template reference such as `shyden-labs/repo-template#115` keeps pointing at the template's issue, and the new repository cites its own issues the same way. Test titles and messages are strings and are left as they are.
7. **CI caches every download, and still takes a newer version** (shyden-labs/repo-template#224): each file a job downloads from outside GitHub's own caches (a runtime, a browser, a scanner, OS packages, tool binaries) goes through `actions/cache`, and package managers use their own cache (`setup-node` `cache: 'npm'`). The cache never blocks a newer version: its key names the exact version a pin or Dependabot moves (Node, keyed on `docker/node/Dockerfile`), or it is restored by prefix while the tool still asks its source for the latest. Each download step has its own `timeout-minutes`, so a stall fails on the step that names what it was fetching. **Every job uses the cache when one is there**, so each job holds only the access it needs (GitHub's security hardening guide). The one exception: a job that publishes a release, a package or a deploy restores nothing from the cache (zizmor's cache-poisoning audit), because a key is a name, not a lock, and a poisoned entry would be built into what ships. A job's `container:` image is pulled before any step, so it stays pinned by digest and Dependabot-bumped instead.

## Using it

1. `gh repo create <name> --public --template shyden-labs/repo-template`. A repo carrying game, art or learning content adds its own content licence.
2. Keep `main` as the one branch and the default.
3. Set up SonarCloud as `docs/sonarcloud.md` describes (CI fails until `SONAR_TOKEN` is set). Then, as the operator, set up the repository: `node scripts/repo-setup.ts <owner/repo> --kind starter|web --release-app <app id> --check <context>=<app id>...` (`starter` for a repository that deploys nothing, `web` for a web app), the project's own App ID as `--release-app`, and one `--check` per required check, each with the id of the app that posts it (GitHub Actions 15368, Codecov 254, SonarCloud 12526), for example `--check "checks / verify"=15368 --check "sonarcloud / sonarcloud"=15368`. Then add a policy in Settings, Actions, Policies (New policy, Active, All workflows) with "Require lockfile" ticked, which no API sets. Run it again whenever the project adds a check.
4. Add the ecosystems your repo uses to `.github/dependabot.yml`, and enable Dependabot alerts and security updates.
5. `npm ci && npm run test:unit`. `npm ci` also installs the pre-commit hook.
6. Set up the project board as `docs/project-board.md` describes.
7. Create the repository's Healthchecks.io check (daily, email alerts), store its ping address as the Actions secret `HEALTHCHECK_DAILY_URL`, and record each token's expiry date as the variable `<TOKEN>_EXPIRES` (`YYYY-MM-DD`); `daily.yml` fails until the secret is set.
