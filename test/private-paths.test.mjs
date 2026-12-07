import test from "node:test";
import assert from "node:assert/strict";

import { isPrivateSitePath } from "../workers/csp.mjs";

test("the private planes are matched the way the router matches them: any case, and as a data request", () => {
  for (const path of [
    "/admin",
    "/admin/posts",
    "/ADMIN",
    "/Admin/Posts",
    "/admin.data",
    "/admin/posts.data",
    "/lab-bench",
    "/lab-bench/runs",
    "/LAB-BENCH",
    "/Lab-Bench/runs",
    "/lab-bench.data",
    "/LAB-BENCH.DATA",
    "/lab-bench/_.data",
  ])
    assert.equal(isPrivateSitePath(path), true, path);
});

test("public pages that only share a prefix stay public", () => {
  for (const path of [
    "/",
    "/research/lab",
    "/laboratory",
    "/administrator",
    "/lab-benchmark",
    "/lab-bench-notes.data",
  ])
    assert.equal(isPrivateSitePath(path), false, path);
});
