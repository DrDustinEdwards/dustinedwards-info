#!/usr/bin/env node
// The last guard before a deploy ships: the Worker config the build wrote must carry the live database and namespace, not
// the placeholders cloudflare.config.ts falls back on when scripts/apply-config-ids.mjs has not written cloudflare.ids.json,
// and both custom domains. `cf deploy --prebuilt` ships what is in .cloudflare/output exactly as built, so a build made
// without the ids would deploy a Worker bound to a database that does not exist.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const path = join(root, ".cloudflare", "output", "v1", "workers", "default", "worker.config.json");

const ZERO_D1 = "00000000-0000-4000-8000-000000000000";
const ZERO_KV = "00000000000000000000000000000000";

/** @param {string} why @returns {never} */
function refuse(why) {
  console.error(`\ncheck-built-config REFUSED: ${why} Nothing was deployed.\n`);
  process.exit(1);
}

/** @type {any} */
let built;
try {
  built = JSON.parse(readFileSync(path, "utf8"));
} catch (error) {
  refuse(
    `${path} could not be read (${error instanceof Error ? error.message : String(error)}); build first.`,
  );
}

const db = built.env?.DB;
const kv = built.env?.APP_KV;
if (db?.type !== "d1" || !db.id || db.id === ZERO_D1)
  refuse("the DB binding is not a live database id.");
if (kv?.type !== "kv" || !kv.id || kv.id === ZERO_KV)
  refuse("the APP_KV binding is not a live namespace id.");
for (const domain of ["dustinedwards.info", "www.dustinedwards.info"]) {
  const listed = (built.domains ?? []).some(
    (/** @type {any} */ d) => (typeof d === "string" ? d : d?.hostname) === domain,
  );
  if (!listed) refuse(`${domain} is not among the built config's domains.`);
}
if (built.name !== "dustinedwards") refuse(`the built Worker is named ${built.name}.`);
console.log("check-built-config: the build carries the live database, namespace and both domains.");
