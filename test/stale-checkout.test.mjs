import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

import { blobSha } from "../scripts/lib/content-source.mjs";
import { staleSources } from "../scripts/lib/stale-checkout.mjs";

function checkout(files) {
  const root = mkdtempSync(path.join(os.tmpdir(), "stale-checkout-"));
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), text);
  }
  return root;
}

const row = (file, text) => ({ path: file, sha: blobSha(text) });

test("a checkout that is exactly D1's copy is not stale", () => {
  const root = checkout({ "content/posts/a.md": "one" });
  assert.deepEqual(
    staleSources([row("content/posts/a.md", "one")], ["content/posts/a.md"], root),
    [],
  );
});

test("a save made through Carrel that the checkout lacks is named, so sync cannot overwrite it", () => {
  const root = checkout({ "content/posts/a.md": "old" });
  const problems = staleSources([row("content/posts/a.md", "new")], ["content/posts/a.md"], root);
  assert.equal(problems.length, 1);
  assert.match(problems[0], /a\.md.*differs from D1/);
});

test("a page D1 holds that the checkout does not is named, and so is one a save deleted", () => {
  const root = checkout({ "content/posts/gone.md": "x" });
  const problems = staleSources(
    [row("content/posts/only-in-d1.md", "y")],
    ["content/posts/gone.md"],
    root,
  );
  assert.equal(problems.length, 2);
  assert.match(problems.join("\n"), /only-in-d1\.md: D1 holds it, the checkout does not/);
  assert.match(problems.join("\n"), /gone\.md: the checkout has it, D1 does not/);
});
