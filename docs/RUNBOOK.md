# RUNBOOK.md

For Dustin, alone, at 2am. Plain words, exact commands, no reading required
first. Commands run in PowerShell from the repo root; the few marked `sh` are shell.

**This is not RECOVERY.md.** That one rebuilds the whole account from nothing
and takes an afternoon. This one gets a broken site working again and takes
minutes. If the account itself is gone, stop reading this and open RECOVERY.md.

**A number in this file is a pointer, never a value.** Counts, secret lists and
gate results live in the code that measures them, and are named here so you can
run the thing rather than trust a sentence someone wrote months ago.

---

## 0. First, thirty seconds

```powershell
curl.exe -s https://dustinedwards.dustin-edwards.workers.dev/health
```

`{"ok":true,...}` means the Worker is up and every check passed. Anything else,
read the `checks` array: the failing check names itself. A 503 with
`{"ok":false}` is the site telling you what is wrong, which is better than
silence. No response at all is section 1.

---

## 1. The site is down

In this order. Stop at the first one that explains it.

**1. Is it just you?** Open the URL on your phone on cell data. If it loads,
the problem is your network or DNS cache, not the site.

**2. Is Cloudflare down?** <https://www.cloudflarestatus.com>. If Workers or D1
is degraded in your region, there is nothing to fix here. Wait, and say so in
the incident note.

**3. Is the Worker deployed and healthy?**

```powershell
npx wrangler deployments status
npx wrangler versions list
```

If the newest version is not the one you expect, go to section 2.

**4. Is it throwing?** Section 6 has the logs. Look at the last five minutes.

**5. Is it D1?**

```powershell
npx wrangler d1 info dustinedwards
npx wrangler d1 execute dustinedwards --remote --command "SELECT COUNT(*) FROM posts"
```

A D1 that answers is not the problem. A D1 that refuses is section 4.

**6. Is it the data rather than the code?** If pages render but the content is
wrong, missing or stale, that is drift, not an outage: section 3.

---

## 2. Roll back a deploy

The fastest fix there is. It takes about fifteen seconds and needs no build.

```powershell
npx wrangler versions list
npx wrangler rollback <VERSION-ID> --message "2am rollback, <one line why>"
```

`<VERSION-ID>` is the version you want to go BACK to, not the broken one.
`versions list` prints them newest first, so it is usually the second row.

Then check the site is actually better:

```powershell
curl.exe -s https://dustinedwards.dustin-edwards.workers.dev/health
```

**Rollback can refuse, and the reason is not obvious.** If a secret was changed
after that version was deployed, wrangler refuses with error 10220 rather than
silently reverting the secret too. Deploy forward instead, or use
`npx wrangler versions secret put <NAME>`, which changes a secret without a
deploy.

**Rolling back does not change the repo.** The code that broke it is still on
`main` and the next deploy (a merge, or the six-hourly run) will put it back. So once the site is stable,
revert it for real, by pull request:

```powershell
git log --oneline -5
git switch -c revert-<SHA>
git revert <SHA>
git push origin revert-<SHA>
gh pr create --fill
```

Its merge redeploys through the deploy workflow once CI is green. To hold that
deploy until morning, run `gh variable set AUTO_DEPLOY --body off` first, and
`gh variable delete AUTO_DEPLOY` to turn it back on.

---

## 3. Rebuild D1 from git

Use this when the CONTENT is wrong: a post missing, a stale render, search
returning nothing. The content's source is D1's `source_files` (docs/PUBLISHING.md), not the checkout: Carrel saves there, so
a checkout can be behind. Pull first (`node scripts/pull-sources.mjs --remote`), then rebuild. Rebuilding the
rendered rows from the pulled files is safe and repeatable rather than a last resort.

**First, just ask it to converge.** The health check does this by itself every
fifteen minutes, so if content drift is the problem it may already be repairing:

```powershell
curl.exe -s https://dustinedwards.dustin-edwards.workers.dev/health
```

Look for `content-drift` in the `checks` array. A procedure file that moved
without its row shows as `procedures-drift` instead, repaired the same way by
the `sync_procedures` tool (same call, `"tool":"sync_procedures"`). A page file
that moved without its row shows as `pages-drift`, a dictionary entry file as `dictionary-drift` (`sync_dictionary`, which also re-derives the page the entry opens) and a publication file as
`publications-drift`, repaired by `sync_pages` and `sync_publications` the same
way. Neither deletes everything on an empty listing, and `sync_publications`
never overwrites a citation count that exists. A `content/llms.txt` that moved
without its settings row shows as `llms-drift`, repaired by `sync_llms`
(docs/LLMS.md). A CV file (`content/cv/`) that moved without its row shows as `cv-drift`, repaired by
`sync_cv`, which also rewrites the CV's search records. The CV's PDF (one object in OG, rendered after each CV save) that is older than D1's CV, or missing,
shows as `cv-pdf-drift`, repaired by `sync_cv_pdf` (docs/CV.md, "The PDF"). A roster cohort file that moved without its row shows as
`roster-drift`, repaired by `sync_roster`. A phage file (`content/phages/`) that moved without its row shows as
`phage-drift`, repaired by `sync_phages`, which also redraws the phage page's table, twin and search records
(docs/PHAGES.md).

**To force it now**, through the operator door, which is the only door:

```powershell
$token = Get-Content $env:OPERATOR_TOKEN_FILE -Raw
curl.exe -s -X POST https://dustinedwards.dustin-edwards.workers.dev/api/operator `
  -H "Authorization: Bearer $($token.Trim())" `
  -H "Content-Type: application/json" `
  -d '{\"tool\":\"sync_posts\",\"args\":{}}'
```

**To rebuild from your machine instead**, which also prints a drift table by
slug:

```powershell
node scripts/pull-sources.mjs --remote   # D1's files over the checkout, so the sync sees what Carrel saved
npm run sync:content -- --remote
```

**How long:** under a minute for this corpus. **What it proves:** every post
row's rendered body came from the markdown at the repository's current blob sha,
through the one render door. **What it does NOT do:** touch media, webmentions
or the Ask index. Webmentions have no repository behind them and cannot be
rebuilt from anything. That is the one table where a restore is the only option.

---

## 4. Restore D1 from a backup

Two paths. Try them in this order.

### 4-pre. The retained nightly dump

Since the Knowledge Base, D1 holds rows the repository does not (webmentions, sealed procedure
versions, inventory lots and locations, lab members and their audit trails). The site Worker's own
cron runs the `backup` job every day at 05:00 UTC (`app/lib/cron-run.server.ts`; by hand, the operator API's `run_job` with `{ job: "backup" }`). It dumps every table to `dustinedwards-backups`
(`BACKUPS`) under `backups/json/<run id>/`, checks the dump against `app/lib/backup/policy.mjs`,
writes `_complete.json` only if the check passes, then prunes to 14 daily, 8 weekly and 6 monthly runs.
`/health` reports `backup.last_ok` and `backup.age_hours` and warns past 26 hours; a failed run is
the `cron` check's warning there, and its error is in the `cron_runs` row. Nothing in the dump is a credential: see `EXCLUDED_TABLES` in the policy file.

Restore it into a copy first, never over the live database. Download a run, then:

```sh
npx wrangler r2 object get dustinedwards-backups/backups/json/<run id>/_complete.json --file dump/backups/json/<run id>/_complete.json   # once per object in the run
npx d1-dump drill --dir dump --backend sqlite
```

The weekly `restore-drill.yml` (devkit's shared drill) does exactly this to the newest complete run, and keeps nothing.

### 4a. Time Travel, first, always

D1 keeps a rolling window of your database and can put it back without any
export existing. This is the fastest and least lossy option and it needs
nothing from this repo.

```powershell
npx wrangler d1 time-travel info dustinedwards
npx wrangler d1 time-travel restore dustinedwards --timestamp "2026-09-08T18:00:00Z"
```

Or restore to a specific bookmark, which `info` prints:

```powershell
npx wrangler d1 time-travel restore dustinedwards --bookmark <BOOKMARK>
```

**It restores IN PLACE and it is destructive.** Everything written after that
timestamp is gone. Before running it, take an export (4b, step 1) so you can
get back whatever you are about to overwrite.

**It cannot be rehearsed.** There is no form of Time Travel that restores into a
different database, so no drill can rehearse it. The first time you run this command will be for
real. That is a known and accepted gap.

### 4b. From a per-table export

`wrangler d1 export` gives no restore for this database as a whole: it refuses while
any fts5 virtual table exists unless `--compatibility sqlite3_cli_only` is passed
(Cloudflare changelog, 2026-11-12), and that dump cannot be imported back into D1.
Search needs the fts5 tables permanently. So the backup is per table.

**1. Take an export of what is there now**, whatever state it is in. Two minutes,
and it is what you fall back to if the restore makes things worse:

```powershell
npm run check:backup -- --remote
```

It prints the directory it wrote to. Copy that directory somewhere you will
find it again before doing anything else.

**2. Rebuild the schema.** If the database is intact and only the data is wrong,
skip this.

```powershell
npx wrangler d1 migrations apply dustinedwards --remote
```

**2a. If you just ran the migrations, EMPTY THE TABLES FIRST.**

A migrated database is not an empty one. `drizzle/0001_init.sql` seeds a
`settings` row, so a restore into a freshly migrated database dies with
`UNIQUE constraint failed: settings.key` and looks exactly like a corrupt
backup. Measured 2026-09-08 by the export drill.

Empty children before parents:

```powershell
$empty = (node scripts/restore-order.mjs --reverse) | ForEach-Object { "DELETE FROM `"$_`";" }
npx wrangler d1 execute dustinedwards --remote --command ($empty -join " ")
```

`scripts/restore-order.mjs` reads the tables and their foreign keys from `drizzle/`, so the list is
never kept by hand. `--reverse` is children first.

Never `DELETE FROM` a search index (`search_identity` or
`search_prose`). The per-table backup rule: the repair there is `('rebuild')`, which is
step 4.

**3. Load the tables back, IN ONE FILE, PARENTS FIRST.**

Do not load them in alphabetical order. `post_tags` references `posts` and `tags`,
and alphabetically a child can come before its parent. Wrangler splits a `--file` across more than one transaction
and `PRAGMA defer_foreign_keys` resets at each commit, so deferring does not
save you. Order does. Measured 2026-09-08, twice, by the export drill failing
both other ways first.

```powershell
$dir = "<DIR>"
$order = node scripts/restore-order.mjs   # parents first, from drizzle/
Remove-Item "$dir\_restore.sql" -ErrorAction Ignore
$order | ForEach-Object {
  if (Test-Path "$dir\$_.sql") { Get-Content "$dir\$_.sql" | Add-Content -Encoding utf8 "$dir\_restore.sql" }
}
node scripts/split-dump.mjs "$dir\_restore.sql"
npx wrangler d1 execute dustinedwards --remote --file "$dir\_restore.sql"
```

Before running that last line, if the migrations made any triggers (they did:
`media_changes_insert` and its siblings write `media_changes` whenever `media` changes),
put a `DROP TRIGGER` for each at the top of `_restore.sql` and its `CREATE TRIGGER`
from `drizzle/` at the bottom. Otherwise loading `media` fires the trigger and the
dump's own `media_changes` rows then fail with `UNIQUE constraint failed:
media_changes.seq`. Found 2026-10-31 by the export drill, which restored 0 posts.

`split-dump` is not optional. D1 refuses one statement over 100 KB (`SQLITE_TOOBIG`) and the
export writes each row as one literal `INSERT`, so a paper's full text in `publications` (five rows
are over the line, the largest about 141 KB) or a long protocol cannot load as exported. The script
rewrites such a row as the `INSERT` plus `UPDATE ... SET col = col || '...'` statements that append
the rest, and throws, naming the statement, if one cannot be cut. Found 2026-10-04 by
the export drill, which failed with `statement too long: SQLITE_TOOBIG` and restored 0 posts.

That order is parents before children, and `restore-order.mjs` derives it again from the
`REFERENCES` clauses in `drizzle/` each time, so a new migration is covered.

wrangler asks you to confirm. **Read the database name in that prompt before you
say yes.** This is the one moment in this runbook where a typo is unrecoverable.

**4. Rebuild the search indexes.** They cannot be restored, only derived. Never
`DELETE FROM` any of them:

```powershell
npx wrangler d1 execute dustinedwards --remote --command "INSERT INTO search_identity (search_identity) VALUES ('rebuild'); INSERT INTO search_prose (search_prose) VALUES ('rebuild');"
```

**5. Converge from the repository** so the rendered bodies match the markdown:
section 3.

**6. Check it.**

```powershell
curl.exe -s https://dustinedwards.dustin-edwards.workers.dev/health
```

**This path is not rehearsed.** The weekly drill proves the nightly dump (4-pre),
so restore from a dump whenever a complete one exists, and use these steps only
when none does.

### 4c. Media

Media is backed up nightly like every other site's: the cron's `media-backup` job copies `MEDIA` to
`files/media/` and `MEDIA_REVISIONS` (earlier file versions) to `files/revisions/` in
`dustinedwards-backups` with d1-dump's `backupFiles` (by hand, the operator API's `run_job` with `{ job: "media-backup" }`), and
capsid-backups copies `files/` to Amazon S3 nightly. `/health` reports `backup.files.media` and
`backup.files.revisions` and warns past 26 hours. RECOVERY.md section 3 has the whole posture.

To put files back, use d1-dump's `restoreFiles` from `files/media/` into `MEDIA` (and `files/revisions/`
into `MEDIA_REVISIONS`). It is a dry run unless `apply` is set, and it skips a file that differs from
its copy unless `overwrite` is set, so it only fills in what was lost. One file by hand:

```powershell
npx wrangler r2 object get dustinedwards-backups/files/media/<key> --file <key> --remote
npx wrangler r2 object put dustinedwards-media/<key> --file <key> --content-type <type> --remote
```

---

## 5. Rotate a secret

**The list is `REQUIRED_SECRETS` in `app/lib/secrets.mjs`.** No count is written
here on purpose. To see what the Worker actually carries:

```powershell
npx wrangler secret list
```

To set one (it prompts, so the value never reaches your shell history):

```powershell
npx wrangler secret put <NAME>
```

Where each one lives, and what breaks if you rotate it and stop there:

| Secret             | Also lives in                                                                                                        | Rotate it alone and...                                                                                                                                                                                                                                                                                                                 |
| ------------------ | -------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `OPERATOR_TOKEN`   | **four holders, see below**                                                                                          | Silent partial failure. Read the box.                                                                                                                                                                                                                                                                                                  |
| `SMOKE_TOKEN`      | `gh secret set SMOKE_TOKEN`, and `.smoke-token` locally                                                              | `check:browser`'s admin cases lose their credential and say so. Nothing public degrades.                                                                                                                                                                                                                                               |
| `OPENALEX_API_KEY` | `OPENALEX_API_KEY` in the gitignored `.dev.vars` (the fetch script) and as a secret on the site Worker (the refresh) | Citation counts on `/research/publications` stop aging forward. D1 keeps serving the last count, so the page looks normal and the dates quietly stop moving. The weekly `refresh_citations` Capsid's watcher calls fails with a 502 naming each DOI, and the watcher opens a finding for it. The loudest symptom is the secrets audit. |

Where a new value comes from is RECOVERY.md section 7, which has a column for
exactly that.

### `OPERATOR_TOKEN` has FOUR holders. Rotate all four or none.

1. The site Worker: `npx wrangler secret put OPERATOR_TOKEN`
2. Capsid's Worker, as `DUSTINEDWARDS_OPERATOR_TOKEN` (the seat sets it on `capsid-mcp`; its `ops_sites.operator` row names it)
3. The admin MCP Worker, from `mcp/`: `npx wrangler secret put OPERATOR_TOKEN -c wrangler.jsonc`
4. The GitHub repository secret: `gh secret set OPERATOR_TOKEN`

And your local file, wherever `$env:OPERATOR_TOKEN_FILE` points, or `npm run
ship` refuses.

**Rotating only the site is the worst outcome, not the safest.** Capsid's watcher
keeps polling health, keeps alerting, and can no longer repair anything it
finds, so you get a watcher that reports problems and silently stops fixing
them. No gate can see this: nothing can read a secret's value to compare two
copies.

Do them in one sitting, then prove it:

```powershell
curl.exe -s https://dustinedwards.dustin-edwards.workers.dev/health
```

and confirm the next Capsid watcher pass repairs rather than reports.

---

## 5b. The admin login (Cloudflare Access)

`/admin` is guarded by the Access application `dustinedwards-login` (team domain
`dustinedwards.cloudflareaccess.com`). Access signs in the person; the Worker then verifies the signed
token itself (`app/lib/access.server.ts`: signature against the team's published keys, `aud` equal to
`ACCESS_AUD`, `iss` equal to the team domain, expiry). Both values are plain vars in `wrangler.jsonc`.

**Who may administer the site is the `ADMIN_EMAIL` secret (the main admin) and the `CO_OWNER_EMAILS` secret (co-owners, comma-separated; full use, no say over admins)**, and the Access policy
`dustinedwards-admin` (Zero Trust > Access > Applications > `dustinedwards-login` > Policies >
`dustinedwards-admin` > the Include rule "Emails") must admit the same people. The Worker checks the
token's email against that roster too, so a policy that admits too much makes nobody else an
administrator (they get a 403). Add or remove an administrator in both: `npx wrangler secret put
ADMIN_EMAIL` or `CO_OWNER_EMAILS` and the policy; no deploy. `ADMIN_EMAIL` unset, nobody is an administrator. Every edit is recorded
under the email in that person's token.

**Machines** (CI, smoke) cannot sign in, so they use an Access service token in a second policy of
the same application (action Service Auth), plus the existing `SMOKE_TOKEN` bearer. A service token
is never an administrator on its own.

**workers.dev and preview URLs** are not covered by the Access application, so a person cannot sign
in there: no token is ever minted for those hosts, and the Worker refuses an unverified one.

**If sign-in is broken:** the Access application's policy is the first place to look (Zero Trust >
Logs > Access). There is no other way in: the old Google sign-in is gone, and `/login` only forwards to
`/admin`. To switch the Access check off, remove `ACCESS_TEAM_DOMAIN` and `ACCESS_AUD` from
the vars and deploy: every request is then treated as not having come through Access.

**Local development:** `vite dev` on localhost is admitted as `dev@localhost` (only when the build is a
development build and the host is localhost; a production build compiles that branch out).

## 5c. The lab sign-in (Cloudflare Access)

`/lab-bench` is the lab members' workspace. Lab members are not administrators: they are the people with an
active row in `members` (managed at `/lab-bench/members`) plus the Primary Owner (`PRIMARY_OWNER_EMAIL`). So
`/lab-bench` has its own Access application, never `dustinedwards-login`: that application's people are
administrators (`ADMIN_EMAIL`, `CO_OWNER_EMAILS`), and a lab token must never open `/admin` (capsid
docs/design/design-identity-roles.md). The Worker checks the lab token against `ACCESS_LAB_AUD` and
refuses an /admin token there, and the reverse at /admin. Until the application exists, `/lab-bench` answers
403 "not set up yet" and admits nobody. Both planes sign a person out of Access after an hour idle
(`withAdminIdle`, workers/app.ts), and every refusal at either one writes an `authz_fail` log line.

Set it up once, in the Cloudflare dashboard (Zero Trust):

1. **The group.** Access controls > Policies > the Rule groups tab > Add a rule group. Name `lab-members`. Include: Emails, one
   per lab member (Capsid's sync keeps it equal to `/lab-bench/members` once it is pinned, step 6). Save, and
   copy the group's id.
2. **The application.** Access controls > Applications > Add an application > Self-hosted. Name
   `dustinedwards-lab-login`. Session duration 24 hours. Public hostname: domain `dustinedwards.info`,
   path `lab-bench`. Identity providers: One-time PIN only.
3. **Its people policy.** In that application, Add a policy: name `dustinedwards-lab-members`, action
   Allow, Include: Rule group `lab-members`. Add a second Include rule, Emails, with the Primary Owner's
   email, so the Primary Owner gets in with no row.
4. **Its machine policy** (only when an instrument or CI needs `/lab-bench`): name `dustinedwards-lab-service`,
   action Service Auth, Include: Service Token, the token for that machine.
5. **The tag.** In the application's Overview, copy the Application Audience (AUD) tag into
   `ACCESS_LAB_AUD` in `wrangler.jsonc.example` (the tag is public, like `ACCESS_AUD`) and merge, which deploys. Check: an unsigned `curl -sI https://dustinedwards.info/lab-bench`
   answers 302 to `dustinedwards.cloudflareaccess.com`.
6. **The sync.** Pin the group in Capsid's `access_sync_groups` (the insert in Capsid
   `migrations/0040_access_sync_groups.sql`, namespace `dustinedwards`, name `lab-members`), and set
   `CAPSID_ACCESS_SYNC_KEY` on this Worker. Until then `/lab-bench/members` records each change and says
   Access was not touched; add or remove the email in `lab-members` by hand.

## 6. Where the logs are

**Workers Logs**, live tail, the first place to look:

```powershell
npx wrangler tail
```

Add `--status error` to see only throws. This is a live stream, so it shows
what is happening NOW and nothing about ten minutes ago.

**Workers Observability**, in the dashboard, for anything already past:
Cloudflare dashboard > Workers & Pages > `dustinedwards` > Logs. Query by
timestamp there; the tail cannot go backwards.

**Sentry**: logs only, no traces, by ruling. Traces stay off deliberately
because spans carry `url.full` and that would put `/preview/<token>` into a
third party. **Not wired up yet**: the project has to be created before this
line means anything. Until then this row is a plan, not a destination.

**UptimeRobot** is the outside opinion: <https://uptimerobot.com>. Two monitors,
the home page and `/health`. If UptimeRobot says up and you say down, the
problem is between you and the site rather than in it.

**The health snapshot** is what the colophon tile reads, and its AGE is the
health-snapshot cron job's liveness. A tile saying "stale" means the job stopped, which is a
different problem from a check failing.

---

## 7. Who to email at Cloudflare

There is no email address. Support on this account is a dashboard ticket:
**dash.cloudflare.com > Support > Contact Support**.

Have these ready, because the first reply always asks for them:

- The account id, in `wrangler.jsonc` (gitignored) or the dashboard URL.
- The Worker name: `dustinedwards`. The D1 name: `dustinedwards`.
- The D1 database id from `npx wrangler d1 info dustinedwards`.
- A Ray ID from a failing request, in the response headers as `cf-ray`.
- The exact UTC timestamp and what you expected instead.

For a platform-wide problem, check <https://www.cloudflarestatus.com> and
subscribe to the incident before opening a ticket. A ticket about a known
incident is slower than the incident page.

**Response time depends on the plan tier and this file does not claim to know
it.** Check the Support screen, which states the entitlement for the account you
are actually logged into.
