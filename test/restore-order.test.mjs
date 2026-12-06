import assert from "node:assert/strict";
import { test } from "node:test";
import { restoreOrder } from "../scripts/restore-order.mjs";

test("every table comes after the tables it references, and dropped tables are gone", () => {
  const order = restoreOrder();
  const at = (n) => order.indexOf(n);
  assert.ok(at("posts") < at("post_tags") && at("tags") < at("post_tags"));
  assert.ok(at("kb_lots") < at("kb_run_lots"));
  for (const dropped of ["user", "account", "session", "verification", "posts_fts"]) {
    assert.equal(at(dropped), -1, `${dropped} was dropped by a migration`);
  }
  assert.equal(at("search_identity"), -1, "a search index is rebuilt, not restored");
});
