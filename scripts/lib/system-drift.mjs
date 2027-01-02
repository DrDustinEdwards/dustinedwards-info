// The parts each public system's repo declares in its Wrangler config that Capsid's model does not
// list, for the daily refresh (scripts/refresh-system-model.mjs): the model may not silently drift
// from what is deployed. Read unauthenticated from raw.githubusercontent.com, as the workflow can.
//
// A part is a Worker (one per config), a D1 database, an R2 bucket, a KV namespace, a queue or a
// Worker's schedule: the binding kinds the model has a container kind for. Containers carry display
// names, not resource names, so a system passes when the model lists at least as many containers
// of each kind as its configs declare parts. The model draws a Worker as the service it is, the
// site it serves or the schedule it runs, so a Worker
// counts against any of those three; and a Worker's cron expressions are one schedule. A private system, one without a repo, and a repo with
// no config the raw host serves (a private repo answers 404 too) are skipped, not failed.
import { ts } from "@dustinedwards/devkit/node/syntax";

// Where a system's configs live in its repo, when not one at the root. The site's repo holds two
// systems: the site and the admin MCP (mcp/); so do Foxing's and Foxhound's.
/** @type {Record<string, string[]>} */
const CONFIGS = {
  "dustinedwards-info": ["cloudflare.config.ts"],
  "dustinedwards-mcp": ["mcp/wrangler.jsonc.example"],
  foxing: ["apps/web/cloudflare.config.ts"],
  "foxing-mcp": ["mcp/wrangler.jsonc.example"],
  foxhound: ["cloudflare.config.ts"],
  "foxhound-mcp": ["mcp/wrangler.jsonc"],
};
// Otherwise the first of these the repo has. A site on cf 1 declares its Worker in cloudflare.config.ts; a gitignored
// wrangler.jsonc leaves its example.
const ROOT_CONFIGS = [
  "cloudflare.config.ts",
  "wrangler.jsonc",
  "wrangler.jsonc.example",
  "wrangler.json",
];

/**
 * The parts a cloudflare.config.ts declares, read as text: the file is TypeScript that a deploy evaluates, and this
 * check only needs the names. Each part has one spelling in the sites' configs: `worker: { name: "x"`, `bindings.d1({
 * name: ... })`, `bindings.r2({ name: ... })`, `NAME: bindings.kv(`, `bindings.queue({ name: "x"` or `triggers.queue({
 * name: "x"`, and `triggers.scheduled(`. A name written `isPreview ? "preview" : "live"` is read as its last string,
 * the production one. A dead-letter queue is not read: it counts with the queue it serves, as in a Wrangler config.
 *
 * @param {string} text
 * @returns {[string, string][]} [kind, name]
 */
function cloudflareConfigPartsOf(text) {
  /** @type {[string, string][]} */
  const parts = [];
  const worker = text.match(/\bworker:\s*\{\s*name:\s*"([^"]+)"/)?.[1];
  if (worker) parts.push(["worker", worker]);
  /** @param {string} kind @param {string} call */
  const named = (kind, call) => {
    for (const m of text.matchAll(
      new RegExp(`bindings\\.${call}\\(\\{\\s*name:\\s*([^,}]*)`, "g"),
    )) {
      const literals = [...m[1].matchAll(/"([^"]+)"/g)];
      const last = literals.at(-1)?.[1];
      if (last) parts.push([kind, last]);
    }
  };
  named("database", "d1");
  named("bucket", "r2");
  // A KV namespace is its id, not its binding: a second binding with the same id is the same namespace (foxing's
  // APP_KV and OAUTH_KV), listed once under the first binding's name.
  const ids = new Set();
  for (const m of text.matchAll(/\b(\w+):\s*bindings\.kv\(\s*(?:\{[^}]*?\bid:\s*([^,}]*))?/g)) {
    const id = m[2]?.trim() || m[1];
    if (!ids.has(id)) parts.push(["kv", m[1]]);
    ids.add(id);
  }
  for (const m of text.matchAll(/(?:bindings|triggers)\.queue\(\{\s*name:\s*"([^"]+)"/g))
    parts.push(["queue", m[1]]);
  if (worker && /triggers\.scheduled\(/.test(text)) parts.push(["cron", worker]);
  return parts;
}

/**
 * Each part once per system, keyed by what names the resource: two Workers binding one APP_KV
 * bind one namespace. A dead-letter queue counts with the queue it serves.
 *
 * @param {any} config
 * @returns {[string, string][]} [kind, name]
 */
const configPartsOf = (config) => [
  ["worker", config.name],
  ...(config.d1_databases ?? []).map((/** @type {any} */ d) => ["database", d.database_name]),
  ...(config.r2_buckets ?? []).map((/** @type {any} */ b) => ["bucket", b.bucket_name]),
  ...(config.kv_namespaces ?? []).map((/** @type {any} */ k) => ["kv", k.binding]),
  ...[...(config.queues?.producers ?? []), ...(config.queues?.consumers ?? [])].map((q) => [
    "queue",
    q.queue,
  ]),
  ...(config.triggers?.crons?.length ? [["cron", config.name]] : []),
];

/** The container kinds a declared part of each kind may be drawn as. */
const DRAWN_AS = /** @type {Record<string, string[]>} */ ({ worker: ["worker", "site", "cron"] });

/**
 * @param {import("../../app/lib/systems.mjs").SystemModel} model
 * @param {string} raw the raw host, https://raw.githubusercontent.com unless a test serves one
 * @returns {Promise<{ missing: string[], checked: string[], skipped: string[] }>}
 */
export async function undeclaredParts(model, raw) {
  const missing = [];
  const checked = [];
  const skipped = [];
  for (const system of model.systems) {
    const repo = system.private ? undefined : system.repos?.[0];
    const slug = repo?.match(/^https:\/\/github\.com\/([^/]+\/[^/]+?)\/?$/)?.[1];
    if (!slug) {
      skipped.push(`${system.id} (${system.private ? "private" : "no GitHub repo"})`);
      continue;
    }
    /** @type {[string, string][][]} */
    const configs = [];
    for (const path of CONFIGS[system.id] ?? ROOT_CONFIGS) {
      const url = `${raw}/${slug}/HEAD/${path}`;
      const response = await fetch(url);
      if (response.status === 404) continue;
      if (!response.ok) throw new Error(`GET ${url} answered ${response.status}`);
      const text = await response.text();
      if (path.endsWith(".ts")) {
        configs.push(cloudflareConfigPartsOf(text));
      } else {
        const parsed = ts.parseConfigFileTextToJson(path, text);
        if (parsed.error) throw new Error(`${url} is not valid JSONC`);
        configs.push(configPartsOf(parsed.config));
      }
      if (!CONFIGS[system.id]) break;
    }
    if (!configs.length) {
      skipped.push(`${system.id} (no Wrangler config readable in ${slug})`);
      continue;
    }
    checked.push(system.id);
    /** @type {Map<string, Set<string>>} */
    const declared = new Map();
    for (const [kind, name] of configs.flat())
      declared.set(kind, (declared.get(kind) ?? new Set()).add(name));
    for (const [kind, names] of declared) {
      const kinds = DRAWN_AS[kind] ?? [kind];
      const listed = model.containers.filter(
        (c) => c.system === system.id && kinds.includes(c.kind),
      ).length;
      if (names.size > listed)
        missing.push(
          `${system.id}: ${names.size} ${kind} in Wrangler (${[...names].join(", ")}), ${listed} in the model`,
        );
    }
  }
  return { missing, checked, skipped };
}
