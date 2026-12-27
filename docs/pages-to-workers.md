# Moving a project from Cloudflare Pages to Workers

The CI design's environments are Workers: Workers Previews for each pull request, a DEV Worker, TEST and
PROD Workers and the front door (`docs/superpowers/specs/2026-12-07-ci-and-environments-design.md`). A
project still on Cloudflare Pages moves to Workers with static assets first, following this recipe
(shyden-labs/repo-template#328). It follows Cloudflare's own guide, [Migrate from Pages to
Workers](https://developers.cloudflare.com/workers/static-assets/migration-guides/migrate-from-pages/)
(read 2026-12-19), and adds the order our environments need. That guide still uses
Cloudflare's older CLI; our projects use `cf`, so the commands here are `cf`'s (checked against cf 1.1.0). Re-read the
guide before each move: what it says about how Workers behaves wins over this page.

Points marked **(shyden.co.uk)** were met in its move (shyden-labs/shyden.co.uk#1419), in local builds and on
CI. No environment of it was live on Workers when this was written.

Do the move on DEV first, then TEST, then PROD, each in its own pull request, and keep the Pages project
until the Worker serving that environment's address has been verified.

Check each environment's Cloudflare API token before its first deploy: one made for Pages cannot deploy a Worker, so the
pull request fails at that step **(shyden.co.uk)**. It needs the account permission Workers Scripts Edit, and D1 Edit
when the project has a D1 database ([Cloudflare's list of token
permissions](https://developers.cloudflare.com/fundamentals/api/reference/permissions/)). Only Shyden can change a
token.

## 1. The Cloudflare config

Write `cloudflare.config.ts` by hand, and delete the older CLI's config file once `cf` deploys. Keep the Pages
project's compatibility date and flags:

```ts
import { bindings, defineConfig } from 'cf/config';

export default defineConfig({
  accountId: '<the account this environment deploys to>',
  worker: {
    name: '<project>',
    compatibilityDate: '<the Pages project date>',
    compatibilityFlags: ['nodejs_compat'],
    entrypoint: './src/worker.ts',
    assets: { notFoundHandling: '404-page' },
    env: { ASSETS: bindings.assets() },
  },
});
```

- A project with no Functions has no `entrypoint` and no `ASSETS` binding.
- The config names no asset folder: the build supplies it. A static site with no Worker code can pass its
  built folder instead (`cf deploy <folder>`).
- Pages chose between a single-page app and a 404 page by itself; Workers needs `notFoundHandling`
  (`'single-page-application'` or `'404-page'`).
- Pages left out `node_modules`, `.DS_Store` and `.git` by itself; Workers needs them in an
  `.assetsignore` file in the asset folder.
- The local server is `cf dev`, and the deploy is `cf deploy --mode <env>`.
  `cf deploy --dry-run` builds and checks without uploading.
- Set `accountId` (or `CLOUDFLARE_ACCOUNT_ID`): `cf` does not choose between several accounts when it runs
  unattended **(shyden.co.uk)**.
- `cf d1 migrations apply` needs `--mode <env>` too when `cloudflare.config.ts` depends on the mode **(Yawelo Idle)**.
- `cf workers deployments create` and `list` print the author's email, and a public repository's CI logs are public: keep
  only the fields you need **(Yawelo Idle)** (shyden-labs/repo-template#445).
- Do not run `cf migrate` on a small helper Worker that has Vite installed: it was set up as a single-page
  app, which would have dropped its routes, custom domain and entry. Use `--dry-run` first, or write the
  config by hand with a `vite.config.ts` holding `cloudflare()` from `@cloudflare/vite-plugin`. Without that
  file the deploy failed with "Cannot resolve entry module index.html" **(shyden.co.uk)**.
- Copy the template's `.gitignore` entries for the local state folders: `cf` and the Vite plugin write caches
  there whatever the config says **(shyden.co.uk)**.

- **A Worker with a Durable Object moves one way.** Once `cf` has deployed it with `exports`, Cloudflare refuses the old
  configuration with `migrations`, and a restore of the version before the move. The refused deploy changes nothing
  **(ShyDesk, on a throwaway Worker: shyden-labs/shydesk#386)**. So do not deploy the branch to a shared DEV while `main` still
  deploys the old way, and plan for [a first live release with no rollback](release-process.md#releases).

## 2. Functions become the Worker's entry

`cf` has no command that compiles a `functions/` folder (the guide uses the older CLI's), so each
Function is moved by hand, and `functions/` is deleted.

**A site built by a framework** uses that framework's own Cloudflare adapter, aimed at Workers. For Astro
**(shyden.co.uk)**:

- Each Function route becomes an on-demand endpoint under `src/pages/`, with `prerender = false`, reading its
  bindings from `env` in `cloudflare:workers`.
- `_middleware` becomes a step in a hand-written `src/worker.ts`, which runs it and then calls the adapter's
  `handle()`.
- A fully prerendered site builds as files only, with **no Worker at all**, so a gate that was in
  `_middleware` would silently stop running. Check that the build output holds a Worker.

**A site without a framework** gets a hand-written Worker. It replaces `context.next()` with
`env.ASSETS.fetch(request)`, `context.env` with `env`, and `context.waitUntil` with `ctx.waitUntil`, and
returns `env.ASSETS.fetch(request)` for every request no route handles.

**A Worker that must see every request first**, such as one checking the Cloudflare Access token on DEV, sets
`assets: { runWorkerFirst: true }`. Without it Workers serves a matching file before the Worker runs, and the
check is skipped for that file. Test it on a static file's address, not only on a page.

## 3. Routing files

- `_headers` and `_redirects` work as on Pages; keep them in the asset folder.
- `_routes.json` is not read by Workers: add `/_routes.json` to `.assetsignore`, and move its rules to
  `assets.runWorkerFirst`. By default Workers serves a matching file before the Worker runs, while
  Pages ran Functions first. List each path the Worker must see first, the bare path as well as its
  wildcard (`["/api", "/api/*"]`), because unlike `_routes.json`, `/api/*` does not match `/api`.
- A request that matches no file can still reach the Worker. Where the old `_routes.json` kept the Worker
  away from some paths, the Worker checks those rules itself and returns `env.ASSETS.fetch(request)` for the
  rest.

## 4. Bindings, variables and secrets

- D1, KV, R2, service bindings, queue producers, variables and secrets all work on Workers; each goes in
  `env` in `cloudflare.config.ts`, per mode, with the same binding names the Functions used.
- Secrets are set again on each new Worker: Pages never shows a stored secret's value, so it comes from where
  it was first kept, or a new one is made. Declare the name with `bindings.secret()`. An agent never reads or
  copies a value: setting each one is Shyden's, in the Cloudflare dashboard, never as a command's argument,
  which the shell would keep in its history.
- Pages' build variables have new names: `CF_PAGES` is `WORKERS_CI`, `CF_PAGES_BRANCH` is
  `WORKERS_CI_BRANCH`, `CF_PAGES_COMMIT_SHA` is `WORKERS_CI_COMMIT_SHA`. `CF_PAGES_URL` has no
  equivalent: a script that read it reads the environment's address from its own config.
- Caching: a Worker runs before the zone's cache, so Cache Rules do not cache what it generates. A
  project that relied on them sets `Cache-Control` on its responses.

## 5. Custom domains, without guessing at downtime

Cloudflare's order, for each environment's address:

1. Deploy the Worker and verify it on its `workers.dev` address, from CI: Indonesia blocks `workers.dev`, so
   it does not open in a browser there. Write down the Pages project's custom domain settings and DNS record.
2. Add a temporary Worker route for the address (`<host>/*`) while the Pages domain is still active, and
   verify the traffic reaches the Worker. Removing the route goes straight back to Pages.
3. Delete the Pages domain's CNAME record, remove the custom domain from the Pages project, and at once
   add the custom domain to the Worker. Cloudflare warns of a possible interruption between the first
   step and the last: make the change between releases, outside the busiest hours.
4. Remove the temporary route and verify the address again, including its after-deploy smoke tests.

Rolling back means removing the Worker's custom domain and restoring the recorded Pages domain and DNS
record. Only once every environment has moved and been verified is the Pages project deleted
(`cf pages delete <project>`), and that deletion is Shyden's.

Workers cannot serve a domain whose nameservers Cloudflare does not manage. Every product's domain must
already be a Cloudflare zone (the design's "each product: own domain" rule).

A Worker takes a custom domain only from its own account. DEV and TEST Workers live in the non-prod account
and the product's domain in the production one, so `dev.` and `test.` go to the front-door Worker
(`workers/front-door/`), which forwards to them.

## 6. Previews and DEV

The template's preview, DEV and front-door workflows (template v0.2.0) expect a Worker. They replace Pages'
branch previews: each pull request gets a Workers Preview at `<ticket>-dev.<domain>`, behind Cloudflare
Access. A project moves to Workers before it adopts those workflows, in its live web app switch order
(`docs/adopting.md`, step 7).

## 7. Two traps after the move

Both were found in Yawelo Idle's move to `cf` (reported 2026-12-19, shyden-labs/repo-template#445):

- `cf workers deployments create` and `cf workers deployments list` print the email address of the account that
  made each deployment. A public repository's CI logs are public, so no workflow runs either; the template's
  workflows and scripts run neither (searched 2026-12-19 and 2026-12-26).
- `cf d1 migrations apply` reads `cloudflare.config.ts` like a deploy does, so when the config depends on the mode it
  needs `--mode <env>` too, the same mode as the environment's `cf deploy --mode <env>` (`cf`'s help: "Mode used to
  evaluate project configuration"); without it the config is read with no mode, not that environment's.

## Which projects move

Measured on 2026-12-08 by each project's own session. Shyden Labs' projects and what each needs is
recorded on shyden-labs/repo-template#328.
