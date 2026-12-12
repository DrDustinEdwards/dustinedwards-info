# dustinedwards.info

Personal site and Cloudflare showcase for Dustin Edwards. React Router 8 with
SSR, running natively on Cloudflare Workers through `@cloudflare/vite-plugin`.

Everything the site serves is either committed to this repo or derived from
something that is. That is the organizing idea, and most of what follows is a
consequence of it.

- **Content is data in D1, seeded from code.** The source is D1's `source_files`,
  which Carrel and the admin write to. The Markdown files under `content/` in the
  repository are its seed and the CI test corpus: a new file is copied into D1
  once, and an edit is made through Carrel. D1 also holds the rendered copy,
  written by two writers through one shared pipeline (ship reports drift; a
  scheduled health check repairs it).
- **The gates are the review.** There is no second reviewer, so a family of
  `check:*` scripts is what stands between a change and production.
  [CI](.github/workflows/ci.yml) runs most of them on a clean checkout.
- **Content and links arrive as HTML from the server.** Machines get every fact
  without script. For people, script is
  welcome wherever it makes the site better: interaction, animation, motion.
  Speed is judged by real-user measures (Core Web Vitals), not byte counts, and
  how far to hydrate public pages is still to be decided. Today public pages
  do not hydrate React: their JavaScript is a set of
  islands (`app/enhance/`), each loaded only where the page marks it, started by
  one same-origin script, `/site.js` (devkit's `siteScript` and `startIslands`).
  No public page runs an inline script. That is the current shape, not a law. `/login` redirects to `/admin`, which Cloudflare Access protects, and the admin plane behind it hydrates.

Rebuilding the platform from nothing is a different job with its own document:
see **[RECOVERY.md](RECOVERY.md)** for every binding, the order they have to be
created in, and what is genuinely unrecoverable. Nothing here repeats it.

## Stack

| Layer     | What                                                                                                                          |
| --------- | ----------------------------------------------------------------------------------------------------------------------------- |
| Runtime   | Cloudflare Workers, Node compatibility on by compatibility date                                                               |
| Framework | React Router 8 (SSR), Vite                                                                                                    |
| Database  | D1 (`dustinedwards`), Drizzle, hand-written migrations                                                                        |
| Auth      | Cloudflare Access in front of `/admin`; the Worker verifies the signed token; the Access policy is the list of administrators |
| Storage   | R2: `dustinedwards-media` (originals), `dustinedwards-og` (derived cards)                                                     |
| Search    | SQLite FTS5, two tokenizers fused by reciprocal rank                                                                          |
| AI        | AI Search instance for the Ask layer, guarded by a Durable Object                                                             |
| Images    | Images binding, transforms derived on request                                                                                 |

Node at the version in `.nvmrc`.

## Getting started

```bash
npm install          # postinstall copies the local database stub, wrangler.jsonc.example, into place
npm run dev
```

`npm run preview:local` builds and serves the production build on
`http://localhost:4173` with no Cloudflare token. That build leaves out AI Search
and Images, which have no local emulation, so Ask is off in it; `wrangler.jsonc`
is not touched. Its processes are killed when it exits, and a run that crashed
is cleaned up by the next one. A fresh worktree needs its local D1 first:
`npx wrangler d1 migrations apply dustinedwards --local`, then
`npm run sync:content -- --local`.

The Worker's configuration is `cloudflare.config.ts` (cf 1 and the Vite plugin 2
read only that). Real resource ids stay out of git, as everywhere in the
portfolio: the D1 and KV ids come from `cloudflare.ids.json`, which is gitignored
and which the deploy writes from what the live Worker is bound to. Without it the
config uses placeholder ids, enough to build and typecheck. `wrangler.jsonc` is
gitignored too: it is a copy of the tracked `wrangler.jsonc.example`, which only
names the local database for `wrangler d1 migrations apply --local`.

## The content pipeline

```
content/posts/*.md                    the source of truth
        |
        +- build:content ------------> content/generated/posts.json  (LOCAL build product, gitignored)
        |                              rendered HTML, search records,
        |                              diagram keys, media refs
        |
        +- build:og       -----------> R2 dustinedwards-og    1200x630 social cards, for posts
        |                              and for the pages under CARDED_PAGE_ROOTS
        +- build:diagrams -----------> public/diagrams/       light + dark SVG pairs
        +- build:assets   -----------> content/generated/assets.json  (public/ manifest)
        |
        +- sync:content   -----------> D1: posts, tags, search_docs, media_refs
```

Order matters: `build:content` first, then `build:og` and `build:diagrams`
(both read the local build product), then `sync:content`. `build:og` takes
its target on every run, `-- --remote` or `-- --local`, and refuses without one. The gate runners
build before the tier reads, so a checkout never needs the file committed.

**Editing a post** means editing and committing the markdown; nothing else is
committed. `sync:content` (or a ship) renders and lands it in D1, and between
those, the scheduled health check's content-drift repair does the same within
one poll. Never write prose straight into a D1 row; it defeats every gate.

There are **two writers** into D1, the build-plus-sync path and the admin
editor, and both render through one shared pipeline (`pipeline.mjs`,
`records.mjs`), which computes a `source_blob_sha` and `render_hash` into
every row. `sync:content` compares those against a fresh build before every
write and reports drift by class; same-source different-render is a
Worker-versus-Node divergence, caught at ship time.

### Carrel writes, through the one save

Posts, pages, the CV and the other writing are edited in Carrel, which reaches
the site through `/api/carrel/v1`. Each save writes ONE source file to D1 (which
carries the version conflict guard), and only then renders and writes the
rows through `renderAndWrite`, the one door to a rendered row. The zod gates
run inside the save. `POST /api/operator` exposes that identical machinery to
agents behind a bearer token. There is exactly one write path. The site's own
admin keeps the Knowledge Base editor, media, mentions and its upkeep tools.

## Media

R2 is the store. The media library's uploads are indexed in site-api's standard
tables (`media`, written by its media library); the site's own files, `public/`
and the generated cards in OG, are indexed in `site_assets`, and the health
endpoint's `media-index-drift` check compares that index with them. **The files
win every conflict:** a row with no file is deleted, a file with no row is
indexed, never the reverse. Its write path is an **event notification, not a dual
write**: OG emits, and a queue consumer derives the row, idempotently, with a
dead-letter queue behind it.

Keys are content-addressed (`sha256` truncated, plus extension), so the filename
lives in the library's `filename` and in the object's custom metadata rather than
in the key itself. Static assets under `public/` are indexed in place rather than
moved.

## Gates

```bash
npm run check           # the offline tier
npm run check:changed   # only the gates that cover what this branch touched
npm run check:all       # adds the ones that read deployed resources
```

The list is derived from the `check:*` scripts in `package.json`, so a new gate
is picked up automatically and an untiered one refuses to run. Every gate runs
even after one fails, because stopping at the first red hides the rest.

A check earns its place by catching real mistakes, or by guarding against harm
that can't be undone. The guards are secrets, migrations, backup,
restore, destructive, policy, headers and urls. The rules that are stated twice and
cannot merge (drafts never public, the schema matching the database, the write
paths) are ordinary tests under `test/`.

**Every gate declares an OBSERVATION BOUNDARY in its header: what it does not
look at.** Read it before trusting a green run: defects have shipped past a
green gate, each in a blind spot nobody had written down.

Beyond the family: `npx tsc -b` for the typecheck (`tsc --noEmit` is a no-op
here), and `node scripts/verify-live.mjs` after a deploy, which asserts against
the running site. **Run verify-live twice after any caching change**, once cold
and once warm. It normally runs seconds after a deploy, when the version-keyed
cache is empty, which hides a warm-cache bug.
`npx knip@6` lists unused files, exports and dependencies from `knip.json`; it is
a report, not a gate.

## Secrets

The list is `REQUIRED_SECRETS` in `app/lib/secrets.mjs`. Each is set with
`wrangler secret put`, never in a file; RECOVERY.md section 7 says what each is
for and where a new one comes from. Neither wrangler file has ever held one.
Local development uses a gitignored `.dev.vars`. The content source is D1 (`source_files`), so saving needs no
secret.

## Deploying

A merge to main deploys. Once CI passes, `.github/workflows/deploy.yml` deploys
main's tip through devkit's worker-deploy, which rolls the Worker back when
`devkit-verify-deploy` refuses it, then runs `scripts/converge.mjs` (the
uptime monitors, the D1 sync and the derived indexes) and deploys the admin MCP the
same way, unless `AUTO_DEPLOY` is `off`. Never run `npm run deploy` by hand or
`cf deploy` or `wrangler deploy` by hand; `.claude/hooks/no-direct-deploy.sh` refuses them.

Migrations are separate and hand-written in `drizzle/`. Add a new numbered file;
never edit an applied one. drizzle-kit is deliberately not a dependency. The
deploy applies a pending migration itself (`devkit-migrations --apply`) when
every statement is additive, after printing the D1 Time Travel restore command; one with a DROP, DELETE, UPDATE or
rename refuses, and you apply it by hand:

```bash
wrangler d1 migrations apply dustinedwards --local
wrangler d1 migrations apply dustinedwards --remote
```

## Repo layout

```
app/
  routes/          React Router routes, public and /admin
  lib/content/     the markdown pipeline. ONE renderer, imported by both writers
  lib/media/       classification, delivery, rebuild
  lib/search/      query parsing, rank fusion, the Ask layer
  db/              Drizzle schema and every query
workers/           the Worker entry, the queue consumer, the Durable Object
content/posts/     the source of truth
content/generated/ build products (most gitignored; assets.json and template-refs.json are committed)
drizzle/           hand-written migrations
scripts/           build steps and the gate family
public/            static assets, indexed in place
```

`CLAUDE.md` carries the working rules for this repo. Read it before making changes.
