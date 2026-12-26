# One lint and format config, released with the template

Ticket: shyden-labs/repo-template#391 (with shyden-labs/repo-template#340). Shyden, 2026-12-19, on where the package lives:
"maybe the library release shouldn't skip the template. it should be part of it".

## What changes for a project

A project depends on `@shyden-labs/eslint-config` instead of copying the rules. Its `eslint.config.js` keeps only what is its
own (ignored folders, Svelte or Astro plugins):

```js
import { defineConfig } from 'eslint/config';
import shyden from '@shyden-labs/eslint-config';

export default defineConfig({ ignores: ['coverage/'] }, shyden({ tsconfigRootDir: import.meta.dirname }));
```

and `package.json` names the format settings: `"prettier": "@shyden-labs/eslint-config/prettier"`. A project that needs
Prettier plugins spreads them in its own config, as Prettier documents. Dependabot brings each new version.

Measured on 2026-12-19: six of the seven projects have their own `eslint.config.js` (36 to 98 lines). Four use the template's
two Prettier settings exactly; Yawelo Idle and shyden.co.uk add plugins and keep Prettier's default width.

## The package

`packages/eslint-config/`, an npm workspace of this repository, plain JavaScript with no build step.

- `index.js`: a function returning the template's present rules (ESLint's recommended, typescript-eslint's strict type-checked,
  the two adjusted rules, unused disable comments as errors). The folder to ignore stays with the project.
- `prettier.js`: `printWidth` 140 and `singleQuote`.
- `@eslint/js` and `typescript-eslint` are dependencies, so one version of the rules comes with the package. `eslint`, `prettier` and
  `typescript` are peer dependencies, as ESLint's "Share Configurations" page says for ESLint.
- repo-template's own `eslint.config.js` and Prettier setting use it through the workspace, so there is no second copy.

## The release

One `v*` tag releases the template and, when the package changed, the package, with the same version. This is Lerna's "fixed
mode" (lerna.js.org, "Version and Publish"): one version line, and "you only publish a new version of a package when you need to".

1. `release-template.yml`, new, starts on a `v*` tag and runs only in this repository. Its first job compares
   `packages/eslint-config/` with the previous release tag. Unchanged: it says so, and nothing is published. Changed: it calls
   `release-library.yml` with `working-directory: packages/eslint-config` and `device-signoff: false`.
2. `release-library.yml` gains `device-signoff` (default `true`). With `false` the gate runs in its existing `--entry` mode: on `main`, every
   required check passed, no device sign-off. It is for a package that runs on no device. Its own push trigger keeps skipping the
   template (shyden-labs/repo-template#340), so one tag starts one release.
3. The stage job already refuses a package whose version is not the tag's, so a change to the package also sets its version to the
   next release's, and a forgotten one stops the release with a message. `docs/release-process.md` says so.
4. npm stages the version, and nothing is public until Shyden approves it with 2FA, as for every library.

npm matches its trusted publisher to the workflow file that started the run, so on npmjs.com it is `release-template.yml`.

## What it costs

- Shyden: one trusted publisher, set once, and one npm approval for each template release that changes the package.
- The package's versions skip numbers: it goes from 0.6.0 to 0.9.0 when 0.7.0 and 0.8.0 did not change it.

## Proof

- Unit: the package's rules equal the template's present ones, read through ESLint's `calculateConfigForFile` for a TypeScript file before and
  after the move; Prettier's resolved options are the same; the shape of
  `release-template.yml`; changed and unchanged packages told apart, and a first release with no earlier package.
- Self-test, red first on CI: `release-library.yml` called with `device-signoff: false` on a commit with no sign-off stages with npm's dry run.
- The first real release is v0.6.0 or later, once Shyden has set the trusted publisher.
- A pilot project's pull request with its lint and format checks green (criterion 4).

## Not in this ticket

Moving the other projects. Each session does its own, after the pilot.
