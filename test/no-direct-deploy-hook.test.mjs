import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

// Replays .claude/hooks/no-direct-deploy.sh: exit 2 blocks, 0 allows.
const HOOK = fileURLToPath(new URL("../.claude/hooks/no-direct-deploy.sh", import.meta.url));
const ROOT = resolve(dirname(HOOK), "../..");

const run = (command, cwd = ROOT) =>
  spawnSync("bash", [HOOK], {
    input: JSON.stringify({ tool_input: { command }, cwd }),
    encoding: "utf8",
  }).status;

const cases = [
  ["npx wrangler deploy", 2],
  ["npm run deploy", 2],
  ["WRANGLER.exe deploy", 2],
  ["npx wrangler versions upload", 2],
  ["npx wrangler deploy --dry-run", 0],
  ["npx cf deploy --prebuilt --mode production", 2],
  ["CF.exe deploy", 2],
  ["cf --env prod deploy", 2],
  [`cf d1 query dustinedwards --sql "SELECT 1"`, 0],
  [`cf d1 query dustinedwards --sql "UPDATE posts SET x = 1"`, 2],
  [`cf d1 raw dustinedwards --batch '[{"sql":"DELETE FROM posts"}]'`, 2],
  [`cf d1 query dustinedwards --local --sql "UPDATE posts SET x = 1"`, 0],
  ["cf d1 delete dustinedwards", 2],
  ["cf -c other.ts deploy --prebuilt", 2],
  ["cf deploy --dry-run", 0],
  ["cf d1 migrations list dustinedwards", 0],
  ["echo cf-deploy docs/cf/deploy.md", 0],
  ["cd ../elsewhere && npm run deploy", 0],
  // A cd after the deploy does not move the deploy.
  ["npm run deploy; cd /tmp", 2],
  ["npm run deploy && cd ..", 2],
  ["npx wrangler deploy; cd ../elsewhere", 2],
  ["npx wrangler versions upload && cd /tmp", 2],
  ["cd $NOPE_UNSET_VAR && npm run deploy", 2],
  ["cd && npm run deploy", 2],
  [`npx wrangler d1 execute dustinedwards --remote --command "SELECT 1;"`, 0],
  [`npx wrangler d1 execute dustinedwards --remote --command "UPDATE posts SET x = 1"`, 2],
  [
    `cd ../elsewhere && npx wrangler d1 execute dustinedwards --remote --command "DELETE FROM posts"`,
    2,
  ],
  ["npx wrangler d1 execute dustinedwards --remote --file x.sql", 2],
  [`npx wrangler d1 execute dustinedwards --command "UPDATE posts SET x = 1"`, 0],
  ["npx wrangler d1 execute --help", 0],
  ["npx wrangler tail", 0],
  ["git status", 0],
];

for (const [command, want] of cases) {
  await test(`${want === 2 ? "blocks" : "allows"}: ${command}`, () => {
    assert.equal(run(command), want);
  });
}
