# How a ticket reaches production (issue shyden-labs/repo-template#231)

Every Shyden Labs project releases the same way, as Shyden ruled on
2026-11-29. There are three environments:

- **DEV**: the work in progress on `develop`, possibly several tickets at once.
- **TEST**: a release believed to be stable, for beta testing before it goes
  live. It is identical to production but has its own database.
- **PROD**: what the public uses. `main` always holds exactly this.

DEV and TEST deploy with no approval. Only the production deploy waits for
Shyden, and only once every automated check on the release is green.

`main` is the default branch, because it holds the stable, live code.
`develop` is where work happens. There are no release branches: a release is
a version tag.

## Steps

1. **A ticket gets its own branch off develop.** One branch per ticket. Tests
   are written first and seen failing, then the code. Every branch takes
   `main` in, by a merge and never a rebase (shyden-labs/repo-template#236): before each push
   the pre-push hook merges `origin/main` into a branch that lacks it and stops,
   so the next push runs every check on the merged code; a conflict stops it
   naming the files. Then it waits its turn in the machine-wide queue and runs
   format, lint and typecheck. CI fails any pull request whose branch lacks
   `origin/main`.
2. **Its pull request is squash-merged into develop when every check is
   green.** CI runs the full suite, coverage and SonarCloud on the pull
   request. A session merges it without asking once every check has passed on
   the pull request's head commit, as one commit per ticket.
3. **develop deploys to DEV.** Every push to `develop` deploys DEV, with no
   approval. When the deploy finishes, the smoke checks DEV is healthy, and a
   failed smoke fails the deploy (README, "After each deploy"). TEST and
   production run the same smoke after their deploys once their workflows
   exist (shyden-labs/repo-template#244).
4. **Shyden says when to release.** A session cuts a release only when Shyden
   asks, or asks him once a milestone's tickets are all closed and `develop`
   is green. A release is a semantic version tag, `vX.Y.Z`, on a `develop`
   commit: the first number for a breaking change, the second for a new
   feature, the third for a fix. Versions only go up, including releases that
   never reach production.
5. **The tag deploys to TEST.** Pushing the tag deploys that commit to TEST
   automatically, with no approval. It also publishes a GitHub pre-release for
   the tag holding two change logs since the previous release: a technical
   one (each ticket's squashed commit and its ticket) and one in plain
   English (each ticket's story). A package publishes the tag to npm under
   the `next` label instead.
6. **TEST is tested.** The end-to-end suites run against TEST automatically,
   and the full device run (every phone and browser) posts its result on the
   tag's commit. Beta testing happens here.
7. **A bad release is never promoted.** It stays on TEST and never goes live.
   The fix goes forward on `develop` and ships as a new tag, whose change logs
   say what changed since the bad one.
8. **Production waits for every check, then for Shyden.** The production
   deploy of a tag first refuses, naming each one, while any check on the
   tag's commit is missing or red: CI, the end-to-end suites on TEST and the
   device run. Only then does it wait for Shyden's one approval. After the
   deploy it runs the project's checks against production.
9. **main moves to the live tag.** Once production is verified, the deploy job
   fast-forwards `main` to the tag (never a force push), and marks the GitHub
   release as the latest, with both change logs since the previous release
   that went live. Nothing else deploys on a push to `main`.
10. **Security fixes from Dependabot land on main first.** GitHub opens
    Dependabot's security pull requests only against the default branch.
    Each one is released from `main` the same way: tag, TEST, every check,
    Shyden's approval. `main` then reaches `develop` through the next branch
    that takes it in, whose pull request lands as a merge commit, never a
    squash, so `main`'s history stays inside `develop` and the next release can
    still fast-forward `main` (the git-flow standard). That is the only merge
    commit `develop` takes: CI refuses one that brings nothing from `main`.
    Routine version updates target `develop`.
11. **A rollback redeploys the previous good tag.** When fixing forward is too
    slow, Shyden approves a production deploy of the last good tag, through
    the same job, with no checks re-run since that tag already passed them.
    `main` never moves backwards. An open issue tracks the rollback until a
    fixed tag goes live. An urgent fix otherwise takes the normal path above.

## Where each part lives

The workflows and scripts that carry out these steps are built under issues
shyden-labs/repo-template#232 to shyden-labs/repo-template#236, and every
project adopts them under shyden-labs/repo-template#237. Until those land,
`docs/release-cut.md` describes the release cut that is being replaced.
