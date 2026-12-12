/// <reference types="node" />
/**
 * The Worker's configuration for dustinedwards.info (cf 1, @cloudflare/vite-plugin 2). It replaces wrangler.jsonc.example
 * and the gitignored wrangler.jsonc that held the live ids.
 *
 * THE LIVE IDS STAY OUT OF GIT. The D1 database and the KV namespace are read from cloudflare.ids.json (gitignored), which
 * scripts/apply-config-ids.mjs writes from what the live Worker is bound to now (and scripts/build-preview.mjs from the
 * preview resources, by name). Without the file the placeholders stand in (a local build, the tests), and
 * scripts/check-built-config.mjs refuses a deploy built on them. Secrets are set with `cf workers secrets`, never here
 * (RECOVERY.md section 7 says what each is for).
 *
 * A PREVIEW (`cf previews deploy`, the Workers Builds Preview command) is this same config evaluated with `isPreview` true:
 * its own database, namespace and buckets, PREVIEW set, no cron, no queues, no mail, no backups, and none of the account-wide
 * bindings a pull request must never write to.
 */
import { bindings, defineConfig, exports, triggers } from "cf/config";
import { existsSync, readFileSync } from "node:fs";

const ZERO_D1 = "00000000-0000-4000-8000-000000000000";
const ZERO_KV = "00000000000000000000000000000000";

/** The ids scripts/apply-config-ids.mjs or build-preview.mjs wrote: `d1`, `kv`, `previewD1`, `previewKv`. */
const idsFile = new URL("cloudflare.ids.json", import.meta.url);
const ids: Partial<Record<"d1" | "kv" | "previewD1" | "previewKv", string>> = existsSync(idsFile)
  ? JSON.parse(readFileSync(idsFile, "utf8"))
  : {};

/**
 * Set only by `npm run preview:local` and a local `check:browser`. AI_SEARCH and IMAGES have no local emulation, so the
 * plugin would open a remote proxy session for them, and that needs a Cloudflare token. This build leaves them (and the
 * browser) out instead. Ask is off in such a build (askAvailable reads the binding). `npm run deploy` rebuilds without
 * the variable, so a build made this way never ships.
 */
const PREVIEW_LOCAL = process.env.PREVIEW_LOCAL === "1";

/** The bindings a preview does not carry: no cron, no mail, no backups, no queues, no CV save and no Ask index. */
const PRODUCTION_ONLY = [
  "CRON_LOCK",
  "CRON_TICKER",
  "BACKUPS",
  "EMAIL",
  "CSP_REPORT_RATE_LIMIT",
  "BROWSER",
  "AI_SEARCH",
  "WEBMENTION_VERIFY",
];
/** The bindings with no local emulation, which would open a remote proxy session. */
const NO_LOCAL_EMULATION = ["AI_SEARCH", "IMAGES", "BROWSER"];

export default defineConfig(({ isPreview }) => {
  const env = {
    // The static assets, read through a binding. The plugin supplies the directory.
    ASSETS: bindings.assets(),
    DB: bindings.d1({
      name: isPreview ? "dustinedwards-preview" : "dustinedwards",
      id: (isPreview ? ids.previewD1 : ids.d1) ?? ZERO_D1,
    }),
    APP_KV: bindings.kv({ id: (isPreview ? ids.previewKv : ids.kv) ?? ZERO_KV }),
    // Two buckets, split on lifecycle: MEDIA is irreplaceable and never emptied; OG holds derived cards, regenerable by
    // build:og, so it may be emptied and rebuilt by command. Neither name carries an account id.
    MEDIA: bindings.r2({ name: isPreview ? "dustinedwards-preview-media" : "dustinedwards-media" }),
    OG: bindings.r2({ name: isPreview ? "dustinedwards-preview-og" : "dustinedwards-og" }),
    // THE REVISION STORE: every earlier set of a file's bytes, kept under replaced/<time>/<key> before a replace, turn or
    // revert overwrites it (app/lib/media/revisions.server.ts). NO SITE CODE PATH EVER DELETES FROM IT (`check:destructive`
    // fails if a delete against this binding appears). Application data, not a backup.
    MEDIA_REVISIONS: bindings.r2({
      name: isPreview ? "dustinedwards-preview-media-revisions" : "dustinedwards-media-revisions",
    }),
    // Media thumbnails: the library derives every size from the one original in R2 through this binding, so without it
    // /media/<key>?w=<n> serves the full-resolution original and says so in x-media-thumb. Account-scoped rather than the
    // /cdn-cgi/image/ URL syntax, which answers 404 (error 1042) on workers.dev.
    IMAGES: bindings.images(),
    // The deployed commit for /health's `sha`: the deploy job's build reads GITHUB_SHA. Empty for a local build.
    DEPLOY_SHA: bindings.text<string>(process.env.GITHUB_SHA ?? ""),
    // The deployed version's upload time, which /health's cron check uses to hold back a job that has not had its first
    // window since the deploy (app/lib/health/response.server.ts).
    CF_VERSION_METADATA: bindings.versionMetadata(),
    // PREVIEW is empty in production and "1" in a preview, so production never carries it set. workers/app.ts and
    // routes/robots.ts read it for noindex.
    PREVIEW: bindings.text<string>(isPreview ? "1" : ""),
    // ACCESS_TEAM_DOMAIN and the AUD tags name the Access applications that guard /admin (dustinedwards-login) and
    // /lab-bench (dustinedwards-login-lab, its own tag so a /admin token is refused at /lab-bench and the reverse). None is
    // a credential: the tag is public in every token Access issues. Empty, /lab-bench would admit nobody.
    ACCESS_TEAM_DOMAIN: bindings.text<string>("dustinedwards.cloudflareaccess.com"),
    ACCESS_AUD: bindings.text<string>(
      "8c6b7c7f4c10df60924047ddc1ef3c60054ebbda50609a1d246716f417f63a25",
    ),
    ACCESS_LAB_AUD: bindings.text<string>(
      "8ec1420e613392850264f5ea03c02479d1fa21c12936625b2c87e62e195d4b80",
    ),
    // The one limiter for the Ask box and the site's exact guards (app/lib/carrel/site-api.server.ts), a Durable Object so
    // the count is exact. A preview has it too.
    ASK_BUDGET: bindings.durableObject({ worker: "dustinedwards", exportName: "AskBudget" }),
    CRON_LOCK: bindings.durableObject({ worker: "dustinedwards", exportName: "CronLock" }),
    CRON_TICKER: bindings.durableObject({
      worker: "dustinedwards",
      exportName: "CronTicker",
    }),
    // The nightly backups (app/lib/backup/d1-backup.server.ts): the D1 dumps under backups/json/, pruned by retention
    // (14 daily, 8 weekly, 6 monthly), and the files backups of MEDIA and MEDIA_REVISIONS under files/media/ and
    // files/revisions/ (d1-dump backupFiles). Capsid's off-account copy takes both to Amazon.
    BACKUPS: bindings.r2({ name: "dustinedwards-backups" }),
    // The publication check's mail (app/lib/publications/notify.server.ts): a new DOI is mailed once to the secret
    // ALERT_EMAIL, from alerts@ on this zone, which has Email Routing on. No destination here: the secret is the one
    // owner of the address.
    EMAIL: bindings.sendEmail({}),
    // /csp-report, which site-runtime's gateway answers for every site: at most 60 reports a minute per client
    // address. An approximate count is fine (an extra report costs a log line). Each Worker has its own namespace id;
    // no other one uses 7201 (checked 2026-11-12).
    CSP_REPORT_RATE_LIMIT: bindings.rateLimit({
      namespace: "7201",
      simple: { limit: 60, period: 60 },
    }),
    // The CV PDF, rendered in the Worker after each CV save (app/lib/cv/pdf.server.ts) and kept as one object in OG:
    // Browser Run through `env.BROWSER.quickAction("pdf", ...)`, no token. A preview has no CV save, and quickAction
    // has no local emulation.
    BROWSER: bindings.browser(),
    // The Ask box's index (instance dustinedwards-ask, its data source this site's D1). It must exist when the
    // Worker is deployed; it has no local emulation.
    AI_SEARCH: bindings.aiSearch({ name: "dustinedwards-ask" }),
    // Webmention verification's producer side (the consumer is the trigger above).
    WEBMENTION_VERIFY: bindings.queue({ name: "dustinedwards-webmention-verify" }),
  };
  // Typed as production, whose bindings code reads; a preview or a local build leaves some out at run time, and the code
  // already checks for each (askAvailable reads AI_SEARCH, the CV render reads BROWSER).
  const loose: Record<string, unknown> = env;
  if (isPreview) for (const name of PRODUCTION_ONLY) delete loose[name];
  if (PREVIEW_LOCAL) for (const name of NO_LOCAL_EMULATION) delete loose[name];
  return {
    worker: {
      name: "dustinedwards",
      compatibilityDate: "2026-09-01",
      // `nodejs_compat` and `nodejs_compat_v2` are both on by default from a compatibility date of 2026-08-04, so neither
      // is listed. enable_request_signal: `request.signal` fires when the client disconnects, which site-runtime reads
      // (react-entry.mjs, log.mjs); it is on by default only from 2026-11-17. nodejs_als: AsyncLocalStorage, which the Sentry
      // SDK keeps each invocation's reports apart with (site-runtime ./sentry). global_fetch_strictly_public: a Worker on a
      // Custom Domain that fetches its own hostname gets a 522 (Cloudflare error 522 docs); with it the site API webmention
      // hook reads the live page through the public front door.
      compatibilityFlags: ["enable_request_signal", "nodejs_als", "global_fetch_strictly_public"],
      // Run the gateway next to D1 (primary in ENAM). A page or API call waits on D1 round trips, each a few ms from there
      // instead of tens of ms or more from the visitor's colo. Static assets and stored pages are still served from the
      // visitor's colo; the Renderer and the cron read the nearest copy instead (site-runtime ./d1-session).
      placement: { region: "aws:us-east-1" },
      entrypoint: "./workers/app.ts",
      // The real domain, as Custom Domains: the zone has no A or CNAME for either name, because a Custom Domain creates its
      // own proxied record. THIS LIST IS THE SOURCE OF TRUTH: a deploy removes a domain attached by hand and missing here.
      // Deploying it needs Zone > Workers Routes > Write on dustinedwards.info (docs/RUNBOOK.md, CUTOVER.md).
      domains: isPreview ? [] : ["dustinedwards.info", "www.dustinedwards.info"],
      // STATED BECAUSE THE DEFAULT BITES: with `domains` set the address is off unless this says otherwise (measured
      // 2026-10-03: the first deploy with the Custom Domains answered 404 there). The browser check's admin cases reach the
      // layout there, because Access guards /admin on the real domain; the Worker refuses a person there (no Access token is
      // ever minted for it) and sends X-Robots-Tag: noindex.
      workersDev: true,
      // INVOCATION LOGS ARE OFF, and that is a PRIVACY setting rather than a cost one: an invocation log carries
      // `request.headers.cookie` and `cf-connecting-ip` (measured: full reader IPs and session cookies were persisted for 7
      // days), and nothing masks one header, so dropping the record is the only way. `enabled` stays true: our own console
      // output and thrown errors are not invocation logs and keep flowing. Visit counts are Cloudflare Web Analytics.
      // TRACES ARE OFF, AND THE `false` IS A RULING (Dustin, 2026-09-08: export logs to Sentry, never traces): a fetch span
      // carries `url.path`, and this site puts a 43-character capability in a path at /preview/<token>. redact_query_string
      // would not help, the token is in the path. Stated even though false is the default (capsid/conventions.md: an
      // upstream default is not a decision), so turning it on is a diff somebody has to argue for.
      observability: {
        enabled: true,
        headSamplingRate: 1,
        logs: { enabled: true, headSamplingRate: 1, invocationLogs: false },
        traces: { enabled: false },
      },
      // Workers Cache in front of the Worker, added for the Images binding (its responses are not cached by Cloudflare and
      // every uncached call is a full decode and re-encode). It is a top-level switch, so it governs every response: a 200
      // with no Cache-Control is cached two hours, and cookies are not in the key, so workers/app.ts defaults every response
      // without an explicit Cache-Control to `private, no-store`. Per-entrypoint settings (exports below) override it.
      cache: { enabled: true },
      // One cron owns the whole set (never left out: when absent the platform leaves whatever cron is registered alone, and an
      // hourly one fired at a Worker with no `scheduled()` for fifteen days, FAILURES.md). Every minute `scheduled()` in
      // workers/app.ts runs site-api's runSchedules and the jobs in app/lib/cron-jobs.mjs through site-runtime's runJobs.
      triggers: isPreview
        ? []
        : [
            triggers.scheduled({ schedule: "* * * * *" }),
            // The site file index write path (site_assets): OG emits a notification and this Worker's queue() handler derives
            // the D1 row, so the Worker writes only to R2 and the two cannot diverge. A permanent failure lands in the
            // dead-letter queue rather than a log line; the consumer re-derives from the object as it is now, so a retry is safe.
            triggers.queue({
              name: "dustinedwards-media-events",
              maxBatchSize: 10,
              maxBatchTimeout: 5,
              maxRetries: 3,
              deadLetterQueue: "dustinedwards-media-events-dlq",
            }),
            // Webmention verification: the route writes the `unverified` row, answers 202 and sends the id here; queue()
            // fetches the source and records the verdict. A Queue rather than `waitUntil`, because a run cut short there is
            // lost; this one is retried, then kept. The consumer skips a row already past `unverified`.
            triggers.queue({
              name: "dustinedwards-webmention-verify",
              maxBatchSize: 10,
              maxBatchTimeout: 5,
              maxRetries: 3,
              deadLetterQueue: "dustinedwards-webmention-verify-dlq",
            }),
          ],
      env,
      // THE TWO ENTRYPOINTS, and which of them the platform may cache (ruled 2026-09-05). workers/app.ts exports a GATEWAY as
      // `default` and a `Renderer` class. The gateway runs on every request and does only what must not be skipped: the HTTPS
      // redirect and the theme cookie read, then it calls `ctx.exports.Renderer` through a loopback with an explicit
      // `cf.cacheKey` and `{ theme }` in props. THE GATEWAY IS CACHE DISABLED: if it were cacheable the platform could answer
      // a request without running it, so the redirect and the cookie read would be skipped on every hit. THE RENDERER'S
      // RESPONSES ARE STORED. `crossVersionCache` is deliberately absent (false), so the Worker version stays in the cache key
      // and a deploy invalidates every entry; turning it on would serve last deploy's HTML, asking for asset URLs the current
      // manifest no longer has.
      exports: {
        default: exports.worker({ cache: { enabled: false } }),
        Renderer: exports.worker({ cache: { enabled: true } }),
        // The three classes already live as SQLite Durable Objects (the old `migrations` v1 and v2-cron-lock, now retired:
        // moving to `exports` needs no data migration). Gradual deploys are not offered for a Worker that declares them.
        AskBudget: exports.durableObject({ storage: "sqlite" }),
        CronLock: exports.durableObject({ storage: "sqlite" }),
        CronTicker: exports.durableObject({ storage: "sqlite" }),
      },
    },
  };
});
