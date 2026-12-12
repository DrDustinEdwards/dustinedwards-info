#!/usr/bin/env node
// The last guard before a deploy ships: the Worker config the build wrote must carry the live database and namespace, not
// the placeholders cloudflare.config.ts falls back on when scripts/apply-config-ids.mjs has not written cloudflare.ids.json,
// and both custom domains. `cf deploy --prebuilt` ships what is in .cloudflare/output exactly as built, so a build made
// without the ids would deploy a Worker bound to a database that does not exist.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ZERO_D1 = "00000000-0000-4000-8000-000000000000";
const ZERO_KV = "00000000000000000000000000000000";

/**
 * What is wrong with a built worker.config.json for this site, as sentences; none when it may ship.
 * @param {any} built
 * @returns {string[]}
 */
export function builtConfigProblems(built) {
  /** @type {string[]} */
  const out = [];
  const db = built?.env?.DB;
  const kv = built?.env?.APP_KV;
  if (db?.type !== "d1" || !db.id || db.id === ZERO_D1)
    out.push("the DB binding is not a live database id.");
  if (kv?.type !== "kv" || !kv.id || kv.id === ZERO_KV)
    out.push("the APP_KV binding is not a live namespace id.");
  for (const domain of ["dustinedwards.info", "www.dustinedwards.info"]) {
    const listed = (built?.domains ?? []).some(
      (/** @type {any} */ d) => (typeof d === "string" ? d : d?.hostname) === domain,
    );
    if (!listed) out.push(`${domain} is not among the built config's domains.`);
  }
  if (built?.name !== "dustinedwards") out.push(`the built Worker is named ${built?.name}.`);
  return out;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const root = join(dirname(fileURLToPath(import.meta.url)), "..");
  const path = join(
    root,
    ".cloudflare",
    "output",
    "v1",
    "workers",
    "default",
    "worker.config.json",
  );
  /** @type {any} */
  let built;
  try {
    built = JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    console.error(
      `\ncheck-built-config REFUSED: ${path} could not be read (${error instanceof Error ? error.message : String(error)}); build first. Nothing was deployed.\n`,
    );
    process.exit(1);
  }
  const problems = builtConfigProblems(built);
  if (problems.length) {
    console.error(`\ncheck-built-config REFUSED: ${problems.join(" ")} Nothing was deployed.\n`);
    process.exit(1);
  }
  console.log(
    "check-built-config: the build carries the live database, namespace and both domains.",
  );
}
