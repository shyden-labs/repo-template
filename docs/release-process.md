# How a ticket reaches production

Every Shyden Labs project releases the same way: GitHub flow with tagged releases, as Shyden approved on
2026-12-07 (the design: [docs/superpowers/specs/2026-12-07-ci-and-environments-design.md](superpowers/specs/2026-12-07-ci-and-environments-design.md);
rolled out under shyden-labs/repo-template#292). It replaces the two-branch process of
shyden-labs/repo-template#231. Each project switches at its turn; until then its old steps stand, and
repo-template itself keeps `develop` until its own switch (plan Task 8).

There are three environments:

- **DEV**: each pull request gets its own, at `<ticket>-dev.<domain>` with fresh data, and every merge to
  `main` deploys DEV main at `dev.<domain>`. Both sit behind Cloudflare Access.
- **TEST**: the release candidate, a public beta with its own data, identical to production otherwise.
- **PROD**: what the public uses.

## Branches and merges

1. **One branch, `main`, the default.** Each ticket's branch comes off `main`. Tests are written first and
   seen failing, then the code, so commits on a ticket branch may be red.
2. **Every check runs on every pull request**, all required: build, format, lint, typecheck and unit tests;
   Codecov's patch coverage; SonarCloud's gate; dependency review (known vulnerabilities, and GPL, AGPL and
   SSPL refused); CodeQL; the title's Conventional Commits type, with the ticket at the end as
   `(Refs #N)`; the workflow checks (GitHub's checker, shellcheck, zizmor and the lockfile check); and, for
   web apps, the end-to-end and integration suites against the pull request's own DEV.
3. **A pull request is squash-merged into `main`** once every required check has passed on its head and it
   is up to date with `main`; the squash commit takes the pull request's title. A session merges a ticket's
   pull request without asking. Every merge to `main` is green.
4. **Dependabot's patch and minor updates merge themselves** when every check passes
   (`.github/workflows/dependabot-automerge.yml`); majors wait for a session to read them.

## Releases

5. **Shyden says when to release.** A session pushes the tag `vX.Y.Z` on `main`'s latest commit, acting as
   the project's App. The version follows the titles since the last release: a breaking change raises the
   major number, a feature the minor, a fix the patch. Only that App can create, move or delete a `v*` tag
   (the `release-tags` ruleset), so nothing else can start a release.
6. **The tag builds the release once.** `build-release.yml` installs, builds, attests the build (GitHub
   artifact attestations) and hands it on; the project's entry workflow verifies the attestation and
   creates the GitHub pre-release with the build and its SHA-256 attached. Releases are immutable: a
   published release's files and tag never change. The same run deploys that build to TEST.
7. **TEST is tested.** TEST's data is bookmarked and migrated, the build is deployed and the smoke checks
   it is healthy, then the end-to-end and integration suites run against TEST. Beta testers report through
   the project's support form; a session files each report and labels the blocking ones.
8. **Production waits for everything, then for Shyden.** Before PROD: every automated check on the
   candidate green, the full real-device run with Shyden's sign-off posted on the tag's commit, and at least
   24 hours on TEST with no open `blocking` issue. A session starts the promotion, Shyden approves, the
   attestation is verified again, PROD's data is bookmarked and migrated, the same build goes live and the
   smoke runs. The release is then marked latest, with plain-English notes drawn from each ticket's story.
9. **A failed candidate is never promoted.** The fix is a new ticket merged to `main`, and the next release
   takes the next version.
10. **Rollback** deploys the previous release's build, which also waits for Shyden's approval. Every
    schema change is backward-compatible (expand and contract), so the previous build runs on the new
    schema. **One kind of release has no way back:** Cloudflare refuses a rollback when a Durable Object class was
    added, renamed, transferred or deleted between the two versions
    ([Rollbacks](https://developers.cloudflare.com/workers/versions-and-deployments/rollbacks/)). The first `cf`
    release of a Worker that has one counts, because `exports` replaces `migrations`. Ship such a change in a
    release of its own, with nothing else in it, say so when asking Shyden to approve PROD, and have a fault in it
    fixed by a new release (shyden-labs/repo-template#436).
11. **An urgent fix while `main` holds unreleased work** merges to `main` first and is cherry-picked to a
    short-lived `hotfix/vX.Y.Z` branch from the live tag, where a session tags the patch release; the
    branch is deleted after. Once the hotfix is live, the candidate it replaced on
    TEST is redeployed there, and its 24 hours start again.

### A web project's release

Steps 6 to 10 are three workflows the project calls with its own commands (for a Worker with D1, the
bookmark is `cf d1 time-travel get-bookmark <database-id>`, the restore `cf d1 time-travel restore
<database-id> --bookmark "$BOOKMARK" --force`, the migration `cf d1 migrations apply <database-id>`,
the deploy `cf deploy --prebuilt`):

1. The tag starts `release-web.yml`. Its gate (`scripts/release-gate.ts --entry`) refuses a commit that is
   neither on `main` nor the head of a `hotfix/vX.Y.Z` branch, or whose required checks did not pass. It calls
   `build-release.yml`, publishes the pre-release with the build attached (`scripts/release-publish.ts`:
   `gh release create <tag> --verify-tag --prerelease --generate-notes <build>`), then calls `deploy-test.yml`
   with the build's artifact ID and SHA-256. It checks the build and its
   attestation, bookmarks and migrates TEST (a failed migration restores the bookmark and deploys nothing),
   deploys, seeds, smokes and runs the suites. Its job runs in the `test` environment, so GitHub records the
   deployment the 24-hour soak is counted from.
2. A session starts `promote-web.yml` with the tag, which calls `promote-prod.yml`. Its gate
   (`scripts/release-gate.ts --prod`) refuses until every rule of step 8 holds, naming each one that does
   not. Then the deploy waits for Shyden's approval in the `prod` environment (his account as required
   reviewer, `main` and `v*` tags only), and verifies, bookmarks, migrates, deploys and smokes as on TEST.
3. When `promoted` is `true`, `promote-web.yml` marks the release latest and no longer a pre-release
   (`gh release edit "$TAG" --prerelease=false --latest`). That needs `contents: write`, so it lives in the
   project's workflow, not in the reusable one. It then names the newest pre-release above the promoted tag
   (`scripts/release-gate.ts <owner/repo> --candidate-after <tag>`): after a hotfix, that is the candidate the
   hotfix replaced on TEST. It goes back on TEST from its own release (`deploy-test.yml` given its tag), and its
   24 hours start again, since the soak counts from the candidate's newest TEST deployment.
4. When the smoke fails after the build went live, `promote-prod.yml` rolls back to the release marked
   latest (`scripts/release-gate.ts <owner/repo> --rollback-target`); the rollback is a PROD deploy too, so
   GitHub asks Shyden to approve it, and that request is his notice. The rolled-back build is smoked again;
   each PROD smoke gets `RELEASE_TAG`, the tag it should find live (the one promoted, then the one rolled
   back to), so it can check the version it finds. With no live release yet, the rollback fails, saying so.

A project with no data (a browser extension) leaves out `bookmark-command`, `migrate-command` and
`restore-command` in both workflows: no bookmark is saved and nothing migrates, and the build still deploys.
A project whose store keeps its own earlier versions gives `promote-prod.yml` a `rollback-command`: after a
failed PROD smoke it runs in place of the redeploy, with `ROLLBACK_TO` set to the tag rolled back to, and the
smoke runs again as usual (shyden-labs/repo-template#318).
Cloudflare credentials: `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` are secrets of the `test`
environment (the Non-Prod account) and of the `prod` environment (the production account), never of the
repository. `deploy-test.yml` and `promote-prod.yml` declare both as optional `workflow_call` secrets, and
`release-web.yml` and `promote-web.yml` pass both by name: GitHub gives a reusable workflow an environment
secret only when its caller passes it, and the deploy job, which runs in the environment, then gets that
environment's value ("Reuse workflows": "If the caller workflow doesn't pass an environment secret, the
secret resolves to an empty string", shyden-labs/repo-template#374). Only the steps whose commands act on Cloudflare
(bookmark, migrate, restore, deploy, seed) see them; the smoke and the suites test the site over the web (shyden-labs/repo-template#356).

Deploys to one environment queue and never cancel a running one. GitHub keeps one waiting deploy per
environment: a third started while one runs and one waits replaces the waiting one.

### A library's release

A library (`--kind starter`, such as playwright-devices) has no TEST or PROD site, so `release-library.yml`
takes the place of steps 6 to 8:

1. The full real-device run passes on `main`'s latest commit. Shyden signs it off, and the session posts
   that on the commit with `scripts/device-signoff.ts`, before any tag: the tag starts the release gate.
2. Shyden says when, and the session pushes the tag `vX.Y.Z` on that commit. The tag and the version in
   `package.json` must match.
3. The gate checks the commit is on `main` (or a `hotfix/vX.Y.Z` branch), that every required check passed
   on its pull request, and the sign-off. The package is then built, attested and staged on npm.
4. Nothing is public until Shyden approves the staged version on npmjs.com with 2FA.
5. Once he says he has approved it, the session starts the library's `smoke.yml` with the version. It checks the
   package as npm serves it: npm shows that version, it installs in an empty folder, every entry in `exports`
   imports, and each command answers `--help` with success. npm tells GitHub nothing about the approval, so
   nothing can start it by itself (shyden-labs/repo-template#440). The library's `.github/workflows/smoke.yml`:

   ```yaml
   name: smoke
   on:
     workflow_dispatch:
       inputs:
         version:
           description: The version Shyden approved, such as 1.2.3.
           type: string
           required: true
   permissions: {}
   jobs:
     smoke:
       permissions:
         contents: read
       uses: shyden-labs/repo-template/.github/workflows/smoke-library.yml@<template tag>
       with:
         package: '@shyden-labs/<name>'
         version: ${{ inputs.version }}
   ```

### The template's own release

The template's tag also releases its lint package, `@shyden-labs/eslint-config`, with the same version, when
`packages/eslint-config/` changed since the release before. `release-template.yml` compares the two tags and calls the library release
without a device sign-off, since the package runs on no device. An unchanged package is not published, so its versions skip numbers.

A pull request that changes the package also sets `version` in `packages/eslint-config/package.json` to the next release's. If it is
forgotten, the release stops before npm and says which version it found. Nothing is public until Shyden approves the staged version
on npmjs.com with 2FA.

## What repo-template provides

repo-template hosts nothing, so it holds the parts every project copies and proves them with its
self-test (`.github/workflows/self-test.yml`): the pull-request checks (`checks.yml`, `sonarcloud.yml`,
`workflow-lint.yml`), the release build (`build-release.yml`), the TEST deploy (`deploy-test.yml`), the PROD
promotion with its gate and rollback (`promote-prod.yml`, `scripts/release-gate.ts`), Dependabot
automation, and the token-expiry check with its heartbeat (`token-expiry.yml`, `.github/actions/heartbeat`).
The self-test runs the deploys as dry runs against a fixture environment that holds no rules or secrets. The
entry and promotion workflows (`release-web.yml`, `promote-web.yml`) publish and mark releases, which needs
`contents: write`, and no pull-request run is given that, so the self-test runs their scripts instead
(`scripts/release-publish.ts --dry-run`, `--candidate-after`), and `tests/unit/release-workflows.test.ts` pins
their shape. The real deploys, front doors and the first real publish are proven in the shyden.co.uk pilot
(shyden-labs/shyden.co.uk#1419).
