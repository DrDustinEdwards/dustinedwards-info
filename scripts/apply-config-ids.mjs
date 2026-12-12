// Writes the redacted values into cloudflare.ids.json for the deploy (deploy.yml's pre-deploy guard and its converge job):
// each value is read from what the live Worker is bound to now, through the Cloudflare API, as mcp/scripts/apply-config.mjs
// does for the admin MCP. cloudflare.config.ts reads the file, so the build binds the database and the namespace the Worker
// was last deployed with, and the deploy needs no secret beyond the Cloudflare token and account id that devkit's
// worker-deploy passes. The account id comes from CLOUDFLARE_ACCOUNT_ID. It never prints a value.

import { errorMessage } from "@dustinedwards/site-runtime/log";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { retryRead } from "./lib/retry.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const IDS_FILE = join(root, "cloudflare.ids.json");
const WORKER = "dustinedwards";

/** @param {string} why @returns {never} */
function refuse(why) {
  console.error(`\napply-config-ids REFUSED: ${why} Nothing was deployed.\n`);
  process.exit(1);
}

/**
 * Each id, and where its value lives: a binding of the live Worker (`type`, `binding`, and the first field of `from` it
 * carries). The settings API names a D1 binding's id `id` or `database_id`, so both are read. A change to the config that
 * renames a binding must fail loudly here, not leave a deploy bound to a database that does not exist.
 * @type {Array<{ key: string, type: string, binding: string, from: string[] }>}
 */
const FIELDS = [
  { key: "d1", type: "d1", binding: "DB", from: ["id", "database_id"] },
  { key: "kv", type: "kv_namespace", binding: "APP_KV", from: ["namespace_id"] },
];

const token = process.env.CLOUDFLARE_API_TOKEN ?? "";
const account = (process.env.CLOUDFLARE_ACCOUNT_ID ?? "").trim();
if (!token || !account) refuse("CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID must both be set.");

const live = await retryRead(
  async () => {
    const response = await fetch(
      `https://api.cloudflare.com/client/v4/accounts/${account}/workers/scripts/${WORKER}/settings`,
      { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(30_000) },
    );
    const body = await response.json().catch(() => ({}));
    if (!response.ok || !Array.isArray(body?.result?.bindings))
      throw new Error(`HTTP ${response.status}`);
    return /** @type {Array<Record<string, unknown>>} */ (body.result.bindings);
  },
  { label: `the settings of ${WORKER}` },
).catch((error) => refuse(`the settings of ${WORKER} could not be read: ${errorMessage(error)}.`));

/** @type {Record<string, string>} */
const ids = {};
for (const field of FIELDS) {
  const bound = live.find((b) => b.name === field.binding && b.type === field.type);
  const value = field.from
    .map((key) => bound?.[key])
    .find((candidate) => typeof candidate === "string" && candidate.trim());
  if (typeof value !== "string" || !value.trim())
    refuse(`${WORKER} has no ${field.type} binding ${field.binding} to copy into ${field.key}.`);
  ids[field.key] = value.trim();
  console.log(`  read ${field.key} from ${field.binding}`);
}

writeFileSync(IDS_FILE, `${JSON.stringify(ids, null, 2)}\n`, "utf8");
// Read back: a write that did not take is invisible from the exit code of writeFileSync.
const after = JSON.parse(readFileSync(IDS_FILE, "utf8"));
for (const field of FIELDS)
  if (after[field.key] !== ids[field.key])
    refuse(`cloudflare.ids.json does not carry ${field.key}.`);

console.log("  cloudflare.ids.json carries every redacted value.");
