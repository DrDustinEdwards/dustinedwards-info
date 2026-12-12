// The Build command for Worker Previews (Cloudflare's Git integration). Cloudflare
// runs it on every push to a PR branch, then `npx cf previews deploy` builds the app as a preview (cloudflare.config.ts with
// `isPreview` true) and publishes it. It writes ONLY the preview resources: the ids are looked up by the preview names and
// written to cloudflare.ids.json for that build, and no production id is ever needed, so a missing lookup refuses rather
// than falling back to anything.

import { errorMessage } from "@dustinedwards/site-runtime/log";
import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { listD1Databases } from "./lib/d1-address.mjs";
import { driftCount } from "./lib/sync-verdict.mjs";
import { runWrangler, wranglerTail } from "./lib/wrangler-run.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

const PREVIEW_D1 = "dustinedwards-preview";
const PREVIEW_KV = "dustinedwards-preview";
const IDS_FILE = join(root, "cloudflare.ids.json");

/** @param {string} why @returns {never} */
function refuse(why) {
  console.error(`\nbuild:preview REFUSED: ${why}\n`);
  process.exit(1);
}

/** @param {string} what @param {string} command */
function step(what, command) {
  console.log(`\nbuild:preview: ${what}`);
  const result = spawnSync(command, { cwd: root, shell: true, stdio: "inherit" });
  if (result.status !== 0)
    refuse(`${what} failed (${command} exited ${result.status ?? "on a signal"}).`);
}

function previewD1Id() {
  const { databases, failure } = listD1Databases();
  if (failure) refuse(`could not list D1 databases${failure}. The build token needs D1 Edit.`);
  const found = databases.find((d) => d.name === PREVIEW_D1);
  if (typeof found?.uuid !== "string" || found.uuid.length === 0) {
    refuse(`no D1 database named ${PREVIEW_D1} in this account.`);
  }
  return found.uuid;
}

function previewKvId() {
  const listed = runWrangler("kv namespace list");
  if (listed.status !== 0) refuse(`could not list KV namespaces: ${wranglerTail(listed.output)}`);
  const start = listed.stdout.indexOf("[");
  if (start === -1) refuse("kv namespace list printed no JSON.");
  /** @type {Array<{ id?: string, title?: string }>} */
  let namespaces;
  try {
    namespaces = JSON.parse(listed.stdout.slice(start));
  } catch (error) {
    refuse(`kv namespace list did not parse: ${errorMessage(error)}`);
  }
  const found = namespaces.find((n) => n.title === PREVIEW_KV);
  if (typeof found?.id !== "string" || found.id.length === 0) {
    refuse(`no KV namespace titled ${PREVIEW_KV} in this account.`);
  }
  return found.id;
}

const d1Id = previewD1Id();
const kvId = previewKvId();

writeFileSync(IDS_FILE, `${JSON.stringify({ previewD1: d1Id, previewKv: kvId }, null, 2)}\n`);
console.log(`build:preview: bound previews to ${PREVIEW_D1} and the ${PREVIEW_KV} KV namespace.`);

step(`migrations on ${PREVIEW_D1}`, `npx cf d1 migrations apply ${d1Id} --dir drizzle`);
// The same build steps, in the same order, as ship's Build step, except the app build: `cf previews deploy` runs
// that itself (with isPreview set), so the Workers Builds preview command does the build after this script.
step("stack artifact", "npm run build:stack");
step("content build", "npm run build:content");
// Ship runs check:content before its sync for the same reason: the sync runs no gate of its own.
step("content check", "npm run check:content");
/**
 * One content sync, its output echoed and returned so the drift line can be read.
 * @returns {{ code: number | null, text: string }}
 */
function syncPreview() {
  const result = spawnSync("npm run sync:content -- --preview", {
    cwd: root,
    shell: true,
    encoding: "utf8",
  });
  const text = `${result.stdout ?? ""}${result.stderr ?? ""}`;
  process.stdout.write(text);
  return { code: result.status, text };
}

/*
 * The preview D1 outlives every push, so after a change to the renderer its rows still hold the old renderer's
 * hashes and the first sync reports RENDER DRIFT (and exits 1, after converging every row). That is the first-sync
 * ordering artifact (a render from the previously deployed Worker), not a defect, and ship tells them apart the same way: a second sync reads zero unless the
 * converge write did not take. Only drift that SURVIVES the converge refuses the build.
 */
console.log(`\nbuild:preview: content sync to ${PREVIEW_D1}`);
const first = syncPreview();
if (first.code !== 0) {
  const drift = driftCount(first.text);
  if (drift === null || drift === 0)
    refuse(`content sync to ${PREVIEW_D1} failed (exited ${first.code ?? "on a signal"}).`);
  console.log(
    "\nbuild:preview: render drift on the first sync, converged; confirming with a second sync",
  );
  const confirm = syncPreview();
  const after = driftCount(confirm.text);
  if (confirm.code !== 0 || after !== 0) {
    refuse(
      `render drift SURVIVED a converge write (second sync: exit ${confirm.code ?? "signal"}, render-drift=${after ?? "unread"}). ` +
        "This is not the first-sync ordering artifact (a render from the previously deployed Worker), which clears on the second run.",
    );
  }
  console.log("build:preview: confirmed benign: the second sync reads render-drift=0.");
}
