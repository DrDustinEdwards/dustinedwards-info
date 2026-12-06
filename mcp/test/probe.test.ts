import { test } from "node:test";
import assert from "node:assert/strict";

import { handleProbe, type ProbeEnv } from "../src/probe.ts";

function kv() {
  const store = new Map<string, string>();
  const env = {
    PROBE_KV: {
      get: async (k: string) => store.get(k) ?? null,
      put: async (k: string, v: string) => void store.set(k, v),
    },
  } as unknown as ProbeEnv;
  return { store, env };
}

const post = (body: string) =>
  new Request("https://probe.example/probe/mcp", { method: "POST", body });

async function captured(body: string) {
  const { store, env } = kv();
  await handleProbe(post(body), env, "https://probe.example");
  return JSON.parse(store.get("capture:00001") ?? "{}").body;
}

test("a client cannot get its own text stored by sending the oversize or unparseable key", async () => {
  const kept = JSON.stringify([
    await captured(JSON.stringify({ OVERSIZED: "a stranger's note" })),
    await captured(JSON.stringify({ UNPARSEABLE: { anything: "here" } })),
  ]);
  assert.doesNotMatch(kept, /stranger|anything|OVERSIZED|UNPARSEABLE/);
});

test("the probe's own oversize and unparseable facts are still kept", async () => {
  assert.deepEqual(await captured("{not json"), { UNPARSEABLE: "9 characters" });
  assert.deepEqual(await captured("x".repeat(20_000)), { OVERSIZED: "over 16384 bytes" });
});
