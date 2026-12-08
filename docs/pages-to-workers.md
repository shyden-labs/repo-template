# Moving a project from Cloudflare Pages to Workers

The CI design's environments are Workers: Workers Previews for each pull request, a DEV Worker, TEST and
PROD Workers and the front door (`docs/superpowers/specs/2026-12-07-ci-and-environments-design.md`). A
project still on Cloudflare Pages moves to Workers with static assets first, following this recipe
(shyden-labs/repo-template#328). It follows Cloudflare's own guide, [Migrate from Pages to
Workers](https://developers.cloudflare.com/workers/static-assets/migration-guides/migrate-from-pages/)
(read 2026-12-08), and only adds the order our environments need. Where the two differ, Cloudflare's
guide wins: re-read it before each move.

Do the move on DEV first, then TEST, then PROD, each in its own pull request, and keep the Pages project
until the Worker serving that environment's address has been verified.

## 1. The Wrangler config

Replace `pages_build_output_dir` with an `assets` block, and keep the Pages project's compatibility date
and flags:

```jsonc
{
  "name": "<project>",
  "compatibility_date": "<the Pages project's date>",
  "compatibility_flags": ["nodejs_compat"],
  "main": "./dist/worker/index.js",
  "assets": { "directory": "./dist/client/", "binding": "ASSETS", "not_found_handling": "404-page" },
}
```

- A project with no Functions has no `main` and no `binding` (the binding is only valid with a Worker
  script).
- Pages chose between a single-page app and a 404 page by itself; Workers needs `not_found_handling`
  (`"single-page-application"` or `"404-page"`).
- Pages left out `node_modules`, `.DS_Store` and `.git` by itself; Workers needs them in an
  `.assetsignore` file in the asset folder.
- `wrangler pages dev` becomes `wrangler dev` (port 8787), and `wrangler pages deploy` becomes
  `wrangler deploy`.

## 2. Functions become the Worker's entry

Compile the `functions/` folder into one Worker script, passing the Pages project's compatibility
settings, since this command does not read them from the config:

```sh
npx wrangler pages functions build --outdir=./dist/worker/ --compatibility-date=<date> --compatibility-flags=nodejs_compat
```

Set `main` to the built script. When no Function handles a request, it falls through to
`env.ASSETS.fetch()`. Cloudflare keeps this command available, and recommends a router such as Hono for
projects that keep growing, since Workers has no file-based routing of its own. That is a later choice for
each project, not part of the move.

`_middleware` files are compiled in with the rest. A project that writes its Worker by hand replaces
`context.next()` with `env.ASSETS.fetch(request)`, `context.env` with `env`, and `context.waitUntil`
with `ctx.waitUntil`.

## 3. Routing files

- `_headers` and `_redirects` work as on Pages; keep them in the asset folder.
- `_routes.json` is not read by Workers: add `/_routes.json` to `.assetsignore`, and move its rules to
  `assets.run_worker_first`. By default Workers serves a matching file before the Worker runs, while
  Pages ran Functions first. List each path the Worker must see first, the bare path as well as its
  wildcard (`["/api", "/api/*"]`), because unlike `_routes.json`, `/api/*` does not match `/api`.
- A request that matches no file can still reach the Worker. Where the old `_routes.json` kept the Worker
  away from some paths, the Worker checks those rules itself and returns `env.ASSETS.fetch(request)` for the
  rest.

## 4. Bindings, variables and secrets

- D1, KV, R2, service bindings, queue producers, variables and secrets all work on Workers; each goes in
  that environment's block of the Wrangler config, with the same binding names the Functions used.
- Secrets are set again on the Worker (`wrangler secret put <name> --env <env>`), from the same values the
  Pages project holds. An agent never reads or copies a secret's value: setting each one is Shyden's.
- Pages' build variables have new names: `CF_PAGES` is `WORKERS_CI`, `CF_PAGES_BRANCH` is
  `WORKERS_CI_BRANCH`, `CF_PAGES_COMMIT_SHA` is `WORKERS_CI_COMMIT_SHA`. `CF_PAGES_URL` has no
  equivalent: a script that read it reads the environment's address from its own config.
- Caching: a Worker runs before the zone's cache, so Cache Rules do not cache what it generates. A
  project that relied on them sets `Cache-Control` on its responses.

## 5. Custom domains, without guessing at downtime

Cloudflare's order, for each environment's address:

1. Deploy the Worker and verify it on its preview address. Write down the Pages project's custom domain
   settings and DNS record.
2. Add a temporary Worker route for the address (`<host>/*`) while the Pages domain is still active, and
   verify the traffic reaches the Worker. Removing the route goes straight back to Pages.
3. Delete the Pages domain's CNAME record, remove the custom domain from the Pages project, and at once
   add the custom domain to the Worker. Cloudflare warns of a possible interruption between the first
   step and the last: make the change between releases, outside the busiest hours.
4. Remove the temporary route and verify the address again, including its after-deploy smoke tests.

Rolling back means removing the Worker's custom domain and restoring the recorded Pages domain and DNS
record. Only once every environment has moved and been verified is the Pages project deleted
(`npx wrangler pages project delete`), and that deletion is Shyden's.

Workers cannot serve a domain whose nameservers Cloudflare does not manage. Every product's domain must
already be a Cloudflare zone (the design's "each product: own domain" rule).

## 6. Previews and DEV

The template's preview, DEV and front-door workflows (template v0.2.0) expect a Worker. They replace Pages'
branch previews: each pull request gets a Workers Preview at `<ticket>-dev.<domain>`, behind Cloudflare
Access. A project moves to Workers before it adopts those workflows, in its live web app switch order
(`docs/adopting.md`, step 7).

## Which projects move

Measured on 2026-12-08 by each project's own session. Shyden Labs' projects and what each needs is
recorded on shyden-labs/repo-template#328.
