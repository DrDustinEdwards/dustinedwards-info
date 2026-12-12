import assert from "node:assert/strict";
import { test } from "node:test";

import { builtConfigProblems } from "../scripts/check-built-config.mjs";

const live = () => ({
  name: "dustinedwards",
  env: {
    DB: { type: "d1", id: "5b4d0c83-1111-4222-8333-444455556666" },
    APP_KV: { type: "kv", id: "0123456789abcdef0123456789abcdef" },
  },
  domains: [{ hostname: "dustinedwards.info" }, "www.dustinedwards.info"],
});

test("a build with the live ids, both domains and the right name may ship", () => {
  assert.deepEqual(builtConfigProblems(live()), []);
});

test("the placeholder database and namespace ids are refused", () => {
  const built = live();
  built.env.DB.id = "00000000-0000-4000-8000-000000000000";
  built.env.APP_KV.id = "00000000000000000000000000000000";
  const problems = builtConfigProblems(built).join(" ");
  assert.match(problems, /DB binding/);
  assert.match(problems, /APP_KV binding/);
});

test("a missing binding, domain or the wrong Worker name is refused", () => {
  const built = live();
  delete (/** @type {any} */ (built.env).DB);
  built.domains = ["dustinedwards.info"];
  built.name = "other";
  const problems = builtConfigProblems(built).join(" ");
  assert.match(problems, /DB binding/);
  assert.match(problems, /www\.dustinedwards\.info is not among/);
  assert.match(problems, /named other/);
  assert.equal(builtConfigProblems({}).length, 5);
});
