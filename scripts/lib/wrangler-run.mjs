import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { loadWranglerView } from "./cloudflare-config.mjs";
import { spawnSyncBounded } from "./retry.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
/** Where the Vite plugin (vite.config.ts persistState) and `wrangler d1 migrations apply --local` keep local state: one place. */
const STATE_DIR = join(root, ".wrangler", "state");
const LOCAL_CONFIG = join(root, ".cloudflare", "wrangler.local.jsonc");

// wrangler resolves a database or bucket NAME through a config, and cloudflare.config.ts is not one it reads. So every
// `--local` run is given the names, ids and migrations directory this one-off file carries, written from cloudflare.config.ts
// itself, and the state directory above. Remote runs address the account by UUID and need neither.
{
  const view = await loadWranglerView();
  mkdirSync(dirname(LOCAL_CONFIG), { recursive: true });
  writeFileSync(
    LOCAL_CONFIG,
    `${JSON.stringify(
      {
        name: view.name,
        compatibility_date: view.compatibility_date,
        d1_databases: view.d1_databases,
        kv_namespaces: view.kv_namespaces,
        r2_buckets: view.r2_buckets,
      },
      null,
      2,
    )}\n`,
  );
}

/** A `--local` command gets the generated config and the shared state directory, unless it names its own. */
function withLocalState(/** @type {string} */ args) {
  if (!/(^|\s)--local(\s|$)/.test(args) || /(^|\s)(--config|-c|--persist-to)(\s|=)/.test(args))
    return args;
  return `${args} --config "${LOCAL_CONFIG}" --persist-to "${STATE_DIR}"`;
}

/**
 * The one way scripts run wrangler: one command string (an args array with `shell: true` concatenates without
 * quoting, and npx needs a shell on Windows), bounded so a hung wrangler fails its caller, buffered for a
 * whole-database export. `stdout` alone is where `--json` writes (stderr after it made the text from the first
 * `[` unparseable); `output` adds stderr and a spawn failure, which is where an error is.
 *
 * @param {string} args
 * @param {{ timeoutMs?: number, cwd?: string }} [options]
 * @returns {{ status: number, stdout: string, output: string }}
 */
export function runWrangler(args, { timeoutMs = 15 * 60_000, cwd } = {}) {
  const result = spawnSyncBounded(`npx wrangler ${withLocalState(args)}`, [], {
    cwd,
    shell: true,
    maxBuffer: 64 * 1024 * 1024,
    timeoutMs,
  });
  return {
    status: result.status ?? 1,
    stdout: result.stdout,
    output: `${result.stdout}${result.stderr}${result.error ? `\n${result.error}` : ""}`,
  };
}

/**
 * The END of wrangler's output, which is where its error is: a head slice reported the banner.
 *
 * @param {string} text
 * @param {number} [max]
 */
export function wranglerTail(text, max = 400) {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && /\w/.test(l) && !/^[⛅🌀]/u.test(l));
  return lines.join(" | ").slice(-max) || "no output";
}
