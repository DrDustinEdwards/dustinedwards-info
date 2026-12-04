// What holds a refreshed system model for Dustin's yes (scripts/lib/model-exposure.mjs). Invented systems.
import assert from "node:assert/strict";
import { test } from "node:test";

import { newExposure } from "../scripts/lib/model-exposure.mjs";

const core = { id: "core", private: false, repos: ["https://github.com/example/core"] };

test("a new system, a system gone public and a new repo link are exposure", () => {
  const before = { systems: [core, { id: "kit", private: true }] };
  const after = {
    systems: [
      { ...core, repos: [...core.repos, "https://github.com/example/core-2"] },
      { id: "kit", private: false },
      { id: "extra", private: false },
    ],
  };
  assert.deepEqual(newExposure(before, after), [
    "core: new repo link https://github.com/example/core-2",
    "kit: now public",
    "extra: new system",
  ]);
});

test("a changed description, a removed system and going private are not", () => {
  const before = { systems: [core, { id: "kit", private: false }, { id: "old", private: false }] };
  const after = { systems: [{ ...core, description: "New words." }, { id: "kit", private: true }] };
  assert.deepEqual(newExposure(before, after), []);
});
