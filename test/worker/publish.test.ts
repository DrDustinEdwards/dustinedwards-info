import { env } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";

import { mediaStore } from "~/db";
import {
  EditorError,
  deletePost,
  regenerateAllFromRepo,
  renderAndWrite,
  savePost,
  validateAndRender,
} from "~/lib/editor/publish.server";
import { syncPostToD1 } from "~/lib/editor/post-rows.server";
import { PolicyError } from "~/lib/editor/publish-policy.mjs";
import { SourceError } from "~/lib/source/store.server";
import { DIVERGENCE_ERROR_NAME } from "~/lib/editor/converge.mjs";
import { postPath } from "~/lib/content/pipeline.mjs";
import { askIndexTick, startAskSync } from "~/lib/search/ask.server";
import { gitBlobSha } from "~/lib/content/hashes.mjs";
import { runHealthChecks } from "~/lib/health/checks.server";

import { post } from "./fixtures";
import { seedMediaRow } from "./media-fixtures";
import { removeSource, source, stubSources, writes, type SourceStub } from "./source-stub";

/* Ask and R2 are absent on purpose: `askSyncAfterWrite` returns null with no `AI_SEARCH`
 * binding, and the save must succeed anyway. */

const publishEnv = () => env as unknown as Parameters<typeof savePost>[0];

let gh: SourceStub;

beforeEach(async () => {
  gh = await stubSources();
});

afterEach(async () => {
  await gh.restore();
});

/* Only `batch` fails: it is the one statement `syncPostToD1` depends on, and failing
 * anything wider would break the corpus read that runs before it. */
/** Fails `failures` D1 batches after letting `through` pass: the source write is a save's first batch. */
function flakyD1(failures: number, through = 1) {
  let passing = through;
  let remaining = failures;
  const db = env.DB;
  const proxy = new Proxy(db, {
    get(target, property) {
      if (property !== "batch") {
        const value = Reflect.get(target, property, target);
        return typeof value === "function" ? value.bind(target) : value;
      }
      return async (statements: D1PreparedStatement[]) => {
        if (passing > 0) {
          passing -= 1;
          return target.batch(statements);
        }
        if (remaining > 0) {
          remaining -= 1;
          throw new Error("planted D1 batch failure");
        }
        return target.batch(statements);
      };
    },
  });
  return { ...env, DB: proxy } as unknown as Parameters<typeof savePost>[0];
}

/** Asserts `pending` is refused by a PolicyError, and returns the policy it names. */
async function refusedPolicy(pending: Promise<unknown>) {
  const error = await pending.catch((e: unknown) => e);
  expect(error).toBeInstanceOf(PolicyError);
  return (error as PolicyError).policy;
}

async function countRows(table: string, where = "", ...binds: unknown[]) {
  const row = await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${table} ${where}`)
    .bind(...binds)
    .first<{ n: number }>();
  return row?.n ?? 0;
}

describe("savePost", () => {
  it("lands the markdown at the post's path and changes no other file", async () => {
    const seed = {
      [postPath("neighbor")]: post("neighbor"),
      "README.md": "# A file a save must not touch\n",
    };
    await gh.restore();
    gh = await stubSources(seed);

    const raw = post("one-file");
    await savePost(publishEnv(), {
      slug: "one-file",
      raw,
      isNew: true,
      actor: { kind: "admin" },
    });

    expect(await writes()).toEqual([
      expect.objectContaining({ path: postPath("one-file"), content: raw }),
    ]);
  });

  it("writes a posts row carrying BOTH provenance hashes", async () => {
    const result = await savePost(publishEnv(), {
      slug: "provenance",
      raw: post("provenance"),
      isNew: true,
      actor: { kind: "admin" },
    });

    const row = await env.DB.prepare(
      "SELECT slug, status, source_blob_sha, render_hash FROM posts WHERE slug = ?1",
    )
      .bind("provenance")
      .first<{ slug: string; status: string; source_blob_sha: string; render_hash: string }>();

    expect(row?.slug).toBe("provenance");
    expect(row?.status).toBe("draft");
    expect(row?.source_blob_sha).toBe(
      await gitBlobSha((await source(postPath("provenance"))) ?? ""),
    );
    expect(row?.render_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(result.record.slug).toBe("provenance");
  });

  it("writes the search_docs rows in the same batch as the post", async () => {
    await savePost(publishEnv(), {
      slug: "indexed",
      raw: post("indexed"),
      isNew: true,
      actor: { kind: "admin" },
    });

    expect(await countRows("search_docs", "WHERE doc_uid = ?1", "post:indexed")).toBeGreaterThan(0);
  });

  it("keeps a cited image from being deleted while any citation of it remains", async () => {
    const key = "dustin-edwards-abcd1234abcd1234-800x600.png";
    await env.MEDIA.put(key, "image bytes");
    await seedMediaRow(key);

    const image = `![alt](/media/${key})`;
    const save = (body: string, isNew: boolean) =>
      savePost(publishEnv(), {
        slug: "cites",
        raw: post("cites", { body }),
        isNew,
        actor: { kind: "admin" },
      });

    await save(`A paragraph.\n\n${image}\n\nAnother paragraph.\n\n${image}\n`, true);
    expect(await mediaStore(env as never).remove(key, 0)).toBe("in-use");
    expect(await env.MEDIA.get(key)).not.toBeNull();

    await save(`A paragraph.\n\n${image}\n`, false);
    expect(await mediaStore(env as never).remove(key, 0)).toBe("in-use");
    expect(await env.MEDIA.get(key)).not.toBeNull();

    /* The refusals above were the citations, not a missing row. */
    await save("A paragraph with no image.\n", false);
    expect(await mediaStore(env as never).remove(key, 0)).toBe("removed");
  });

  it("records two citations whose parts collide under a space join as two rows", async () => {
    /* The pipeline's forms carry no spaces, so no rendered post produces this
     * pair; the writer is handed it directly to prove the dedup keeps both. */
    const record = await validateAndRender(publishEnv(), "collide", post("collide"));
    record.mediaRefs = [
      { key: "og/cover-1.png", form: "inline", detail: "line 3 alt" },
      { key: "og/cover-1.png", form: "inline line", detail: "3 alt" },
    ];
    await syncPostToD1(publishEnv(), record);

    expect(await countRows("media_refs", "WHERE source_id = ?1", "collide")).toBe(2);
  });

  it("REFUSES when main moved under the caller (expectedHeadSha)", async () => {
    await expect(
      savePost(publishEnv(), {
        slug: "stale",
        raw: post("stale"),
        isNew: true,
        expectedHeadSha: "0000000000000000000000000000000000000000",
        actor: { kind: "admin" },
      }),
    ).rejects.toBeInstanceOf(SourceError);

    /* The guard runs before the write, so a refused save writes nothing anywhere. */
    expect(await writes()).toHaveLength(0);
    expect((await source(postPath("stale"))) !== undefined).toBe(false);
    expect(await countRows("posts", "WHERE slug = ?1", "stale")).toBe(0);
  });

  it("REFUSES an operator's first publication, naming the policy", async () => {
    const policy = await refusedPolicy(
      savePost(publishEnv(), {
        slug: "never-public",
        raw: post("never-public", { draft: false }),
        isNew: true,
        actor: { kind: "operator", id: "test" },
      }),
    );

    expect(policy).toBe("first-publish-requires-admin");
    expect((await source(postPath("never-public"))) !== undefined).toBe(false);
  });

  it("RETRIES a failed D1 write once and reports that it retried", async () => {
    /* The commit lands first with no compensating revert: a D1 fault leaves the repo
     * ahead rather than undoing authoritative writing to tidy a derived index. */
    const raw = post("retried");
    const result = await savePost(flakyD1(1), {
      slug: "retried",
      raw,
      isNew: true,
      actor: { kind: "admin" },
    });

    expect(result.d1Retried).toBe(true);
    expect(await source(postPath("retried"))).toBe(raw);
    expect(await countRows("posts", "WHERE slug = ?1", "retried")).toBe(1);
  });

  it("RECORDS a divergence in KV when every attempt fails, and the commit stands", async () => {
    const raw = post("diverged");
    const error = await savePost(flakyD1(Number.POSITIVE_INFINITY), {
      slug: "diverged",
      raw,
      isNew: true,
      actor: { kind: "admin" },
    }).catch((e: unknown) => e);

    expect((error as Error).name).toBe(DIVERGENCE_ERROR_NAME);
    expect((error as Error).message).toContain("diverged");
    expect((error as Error).message).toContain("Do NOT save again");

    expect(await source(postPath("diverged"))).toBe(raw);
    expect(await countRows("posts", "WHERE slug = ?1", "diverged")).toBe(0);

    /* The record goes to KV, never D1: D1 is the store that just failed. */
    const stored = await env.APP_KV.get("publish:divergence:diverged");
    expect(stored).toBeTruthy();
    expect(JSON.parse(stored ?? "{}")).toMatchObject({ slug: "diverged" });
  });

  it("writes nothing to the database when the source write fails", async () => {
    const postsBefore = await countRows("posts");

    await expect(
      savePost(flakyD1(1, 0), {
        slug: "never-committed",
        raw: post("never-committed", {
          body: "Body.\n\n![alt](/media/dustin-edwards-feed1234feed1234-400x300.png)\n",
        }),
        isNew: true,
        actor: { kind: "admin" },
      }),
    ).rejects.toThrow("planted D1 batch failure");

    expect((await source(postPath("never-committed"))) !== undefined).toBe(false);
    expect(await countRows("posts")).toBe(postsBefore);
    expect(await countRows("search_docs", "WHERE doc_uid = ?1", "post:never-committed")).toBe(0);
    expect(await countRows("media_refs", "WHERE source_id = ?1", "never-committed")).toBe(0);
  });
});

describe("savePost refreshes the other posts' derived lists", async () => {
  const admin = { kind: "admin" } as const;
  const live = (slug: string, overrides: Parameters<typeof post>[1] = {}) =>
    post(slug, { draft: false, date: "2026-01-02", ...overrides });
  const save = async (
    slug: string,
    raw: string,
    target: Parameters<typeof savePost>[0] = publishEnv(),
  ) =>
    savePost(target, {
      slug,
      raw,
      isNew: !((await source(postPath(slug))) !== undefined),
      actor: admin,
    });
  /* D1 persists across the cases of a file, so earlier posts' lists may also move: assert on the slug that must. */
  const updatedBy = (result: { neighbors: unknown }) =>
    (result.neighbors as { updated: string[] }).updated;
  const lists = async (slug: string) => {
    const row = await env.DB.prepare(
      "SELECT related, backlinks, updated_at, source_blob_sha, render_hash FROM posts WHERE slug = ?1",
    )
      .bind(slug)
      .first<{
        related: string | null;
        backlinks: string | null;
        updated_at: number;
        source_blob_sha: string;
        render_hash: string;
      }>();
    return {
      related: JSON.parse(row?.related ?? "[]") as Array<{ slug: string }>,
      backlinks: JSON.parse(row?.backlinks ?? "[]") as Array<{ slug: string }>,
      row,
    };
  };

  it("gives a linked-to post its backlink and a tag-sharing post its related entry, with no sync", async () => {
    await save("link-target", live("link-target"));
    const before = await lists("link-target");
    expect(before.backlinks).toEqual([]);
    expect(before.related).toEqual([]);

    const linker = live("link-source", {
      body: "See [the target](/writing/link-target) for the background.\n",
    });
    const result = await save("link-source", linker);

    expect(result.neighbors).toMatchObject({ ok: true });
    expect(updatedBy(result)).toContain("link-target");
    expect(updatedBy(result)).not.toContain("link-source");
    const after = await lists("link-target");
    expect(after.backlinks.map((b) => b.slug)).toEqual(["link-source"]);
    expect(after.related.map((r) => r.slug)).toEqual(["link-source"]);
    /* Only the two derived columns moved: the neighbor's source, render and revision are its own. */
    expect(after.row?.source_blob_sha).toBe(before.row?.source_blob_sha);
    expect(after.row?.render_hash).toBe(before.row?.render_hash);
    expect(after.row?.updated_at).toBe(before.row?.updated_at);
  });

  it("takes the saved post back out of the others' lists when it is unpublished", async () => {
    await save("kept-target", live("kept-target"));
    await save(
      "dropped-source",
      live("dropped-source", { body: "See [it](/writing/kept-target).\n" }),
    );
    const listed = await lists("kept-target");
    expect(listed.backlinks).toHaveLength(1);
    expect(listed.related.map((r) => r.slug)).toContain("dropped-source");

    const result = await save(
      "dropped-source",
      live("dropped-source", { body: "See [it](/writing/kept-target).\n", draft: true }),
    );

    expect(result.neighbors).toMatchObject({ ok: true });
    expect(updatedBy(result)).toContain("kept-target");
    const after = await lists("kept-target");
    expect(after.backlinks).toEqual([]);
    expect(after.related.map((r) => r.slug)).not.toContain("dropped-source");
  });

  it("rewrites nothing when no other post's lists change", async () => {
    await save("quiet-one", live("quiet-one", { tags: "[alpha]" }));
    const raw = live("quiet-two", { tags: "[beta]" });
    await save("quiet-two", raw);
    /* An edit that moves no tag and adds no link leaves every list as it was, so no row is written. */
    const result = await save(
      "quiet-two",
      `${raw}
A changed line.
`,
    );
    expect(result.neighbors).toMatchObject({ ok: true, updated: [], purged: null });
  });

  it("REPORTS a failed neighbor write, and the commit and the saved row stand", async () => {
    await save("report-target", live("report-target"));
    /* The source write is the first batch, the save's own row the second, the neighbor batch the third. */
    let batches = 0;
    const flaky = new Proxy(env.DB, {
      get(target, property) {
        if (property !== "batch") {
          /* The binding keeps private state, so read it from the binding itself, not through the proxy. */
          const value = Reflect.get(target, property, target);
          return typeof value === "function" ? value.bind(target) : value;
        }
        return async (statements: D1PreparedStatement[]) => {
          batches += 1;
          if (batches === 3) throw new Error("planted neighbor batch failure");
          return target.batch(statements);
        };
      },
    });
    const raw = live("report-source", { body: "See [it](/writing/report-target).\n" });
    const result = await save("report-source", raw, {
      ...env,
      DB: flaky,
    } as unknown as Parameters<typeof savePost>[0]);

    expect(result.neighbors).toMatchObject({ ok: false });
    expect((result.neighbors as { message: string }).message).toContain(
      "planted neighbor batch failure",
    );
    expect(await source(postPath("report-source"))).toContain("See [it](/writing/report-target).");
    expect(await countRows("posts", "WHERE slug = ?1", "report-source")).toBe(1);
    expect((await lists("report-target")).backlinks).toEqual([]);

    /* Self-healing: the next save of any post re-derives every stale list. */
    const next = await save("report-source", `${raw}\nOne more line.\n`);
    expect(next.neighbors).toMatchObject({ ok: true });
    expect(updatedBy(next)).toContain("report-target");
  });
});

describe("savePost and the frontmatter `updated` date", () => {
  const updatedAt = async (slug: string) =>
    (
      await env.DB.prepare("SELECT updated_at FROM posts WHERE slug = ?1")
        .bind(slug)
        .first<{ updated_at: number }>()
    )?.updated_at ?? 0;

  it("writes the frontmatter date at UTC midnight, as the bulk sync does", async () => {
    const raw = post("dated").replace("draft: true", "draft: true\nupdated: 2026-03-05");
    await savePost(publishEnv(), { slug: "dated", raw, isNew: true, actor: { kind: "admin" } });
    expect(await updatedAt("dated")).toBe(Date.UTC(2026, 2, 5) / 1000);

    /* A later edit moving the date moves the column with it. */
    const moved = `${raw.replace("2026-03-05", "2026-04-06")}\nA changed line.\n`;
    await savePost(publishEnv(), {
      slug: "dated",
      raw: moved,
      isNew: false,
      actor: { kind: "admin" },
    });
    expect(await updatedAt("dated")).toBe(Date.UTC(2026, 3, 6) / 1000);
  });

  it("stamps the save's own time when the post carries no date, as before", async () => {
    const before = Math.floor(Date.now() / 1000);
    await savePost(publishEnv(), {
      slug: "undated",
      raw: post("undated"),
      isNew: true,
      actor: { kind: "admin" },
    });
    expect(await updatedAt("undated")).toBeGreaterThanOrEqual(before - 1);
    expect(await updatedAt("undated")).toBeLessThanOrEqual(Math.floor(Date.now() / 1000) + 1);
  });
});

describe("renderAndWrite", () => {
  it("REFUSES to write a row when the rendered bytes are not the committed blob", async () => {
    await expect(
      renderAndWrite(publishEnv(), "mismatched", post("mismatched"), "0".repeat(40)),
    ).rejects.toBeInstanceOf(EditorError);

    expect(await countRows("posts", "WHERE slug = ?1", "mismatched")).toBe(0);
    expect(await countRows("search_docs", "WHERE doc_uid = ?1", "post:mismatched")).toBe(0);
  });
});

describe("the FTS indexes", () => {
  const INDEXES = ["search_identity", "search_prose"];
  const ftsEquality = async () =>
    (await runHealthChecks(publishEnv())).checks.find((c) => c.name === "fts-equality");

  it("stay consistent with their content through a save and a delete, and drift is reported", async () => {
    for (const slug of ["fts-kept", "fts-gone"]) {
      await savePost(publishEnv(), {
        slug,
        raw: post(slug),
        isNew: true,
        actor: { kind: "admin" },
      });
    }
    await deletePost(publishEnv(), { slug: "fts-gone", actor: { kind: "admin" } });

    /* Rank 1 checks each index against its external content table, not only itself. */
    for (const index of INDEXES) {
      await env.DB.prepare(
        `INSERT INTO ${index} (${index}, rank) VALUES ('integrity-check', 1)`,
      ).run();
    }
    expect(await ftsEquality()).toMatchObject({ ok: true });

    /* A hook, not a `finally`: a rebuild that threw there would replace the assertion's failure. */
    onTestFinished(async () => {
      await env.DB.prepare(
        `INSERT INTO search_identity (search_identity) VALUES ('rebuild')`,
      ).run();
    });
    await env.DB.prepare(
      `INSERT INTO search_identity (search_identity) VALUES ('delete-all')`,
    ).run();
    expect(await ftsEquality()).toMatchObject({ ok: false });
  });
});

describe("deletePost", () => {
  it("lands ONE deletion commit and clears every row the post owned", async () => {
    const key = "/media/dustin-edwards-beef1234beef1234-400x300.png";
    await savePost(publishEnv(), {
      slug: "doomed",
      raw: post("doomed", { body: `Body.\n\n![alt](${key})\n` }),
      isNew: true,
      actor: { kind: "admin" },
    });
    expect(await countRows("posts", "WHERE slug = ?1", "doomed")).toBe(1);
    expect(await countRows("media_refs", "WHERE source_id = ?1", "doomed")).toBeGreaterThan(0);

    const before = (await writes()).length;
    await deletePost(publishEnv(), { slug: "doomed", actor: { kind: "admin" } });

    /* A DELETION IS ONE REVISION WITH NO CONTENT, on the post's path alone. */
    expect((await writes()).slice(before)).toEqual([
      expect.objectContaining({ path: postPath("doomed"), content: null }),
    ]);
    expect((await source(postPath("doomed"))) !== undefined).toBe(false);

    expect(await countRows("posts", "WHERE slug = ?1", "doomed")).toBe(0);
    expect(await countRows("search_docs", "WHERE doc_uid = ?1", "post:doomed")).toBe(0);
    /* Leftover media_refs would permanently refuse a media delete, because the
     * resolver and the table disagree and the union fails closed. */
    expect(await countRows("media_refs", "WHERE source_id = ?1", "doomed")).toBe(0);
  });

  it("REFUSES an operator's delete, naming the policy, before reading the file", async () => {
    await savePost(publishEnv(), {
      slug: "operator-cannot-delete",
      raw: post("operator-cannot-delete"),
      isNew: true,
      actor: { kind: "admin" },
    });

    const before = (await writes()).length;
    const policy = await refusedPolicy(
      deletePost(publishEnv(), {
        slug: "operator-cannot-delete",
        actor: { kind: "operator", id: "test" },
      }),
    );

    expect(policy).toBe("delete-requires-admin");
    /* The policy check comes first so a refused caller cannot learn which slugs exist
     * from the difference between two error messages. */
    expect((await writes()).slice(before)).toHaveLength(0);
    expect(await countRows("posts", "WHERE slug = ?1", "operator-cannot-delete")).toBe(1);
  });

  it("REPORTS a refused Ask sync, which is not the same answer as Ask being off", async () => {
    await savePost(publishEnv(), {
      slug: "ask-stuck",
      raw: post("ask-stuck"),
      isNew: true,
      actor: { kind: "admin" },
    });

    const withBrokenAsk = {
      ...env,
      AI_SEARCH: {
        update: async () => {
          throw new Error("planted AI Search outage");
        },
        jobs: {
          create: async () => {
            throw new Error("planted AI Search outage");
          },
        },
      },
    } as unknown as Parameters<typeof deletePost>[0];
    const result = await deletePost(withBrokenAsk, { slug: "ask-stuck", actor: { kind: "admin" } });

    expect(result.askRemoval).toMatchObject({ ok: false });
    expect(await countRows("posts", "WHERE slug = ?1", "ask-stuck")).toBe(0);
  });
});

describe("startAskSync", () => {
  it("gives up on an AI Search that never answers, so a write is not held past Carrel's 20 seconds", async () => {
    vi.useFakeTimers();
    onTestFinished(() => void vi.useRealTimers());
    const hung = {
      ...env,
      AI_SEARCH: { update: async () => {}, jobs: { create: () => new Promise(() => {}) } },
    } as unknown as Parameters<typeof startAskSync>[0];
    const asked = startAskSync(hung, "hung");
    await vi.advanceTimersByTimeAsync(8000);
    expect(await asked).toMatchObject({
      ok: false,
      error: expect.stringContaining("did not start a sync"),
    });
  });
});

describe("askIndexTick", () => {
  it("leaves a newer sync's row and its again-request when the sync it read has ended", async () => {
    await env.DB.prepare("DELETE FROM settings WHERE key LIKE 'ask:index:%'").run();
    await env.DB.batch([
      env.DB.prepare("INSERT INTO settings (key, value) VALUES ('ask:index:job', 'old')"),
      env.DB.prepare("INSERT INTO settings (key, value) VALUES ('ask:index:again', 'why')"),
    ]);
    const racing = {
      ...env,
      AI_SEARCH: {
        jobs: {
          get: () => ({
            // A publish asks for a newer sync while the tick is reading this one.
            info: async () => {
              await env.DB.prepare(
                "UPDATE settings SET value = 'new' WHERE key = 'ask:index:job'",
              ).run();
              return { ended_at: "2026-11-29 00:00:00" };
            },
          }),
        },
      },
    } as unknown as Parameters<typeof askIndexTick>[0];
    await askIndexTick(racing);
    const { results } = await env.DB.prepare(
      "SELECT key, value FROM settings WHERE key LIKE 'ask:index:%' ORDER BY key",
    ).all();
    expect(results).toEqual([
      { key: "ask:index:again", value: "why" },
      { key: "ask:index:job", value: "new" },
    ]);
  });
});

describe("regenerateAllFromRepo", () => {
  it("clears every row a post removed from the repository owned, as a delete does", async () => {
    const key = "/media/dustin-edwards-feed5678feed5678-400x300.png";
    for (const slug of ["regen-kept", "regen-orphan"]) {
      await savePost(publishEnv(), {
        slug,
        raw: post(slug, { body: `Body.\n\n![alt](${key})\n` }),
        isNew: true,
        actor: { kind: "admin" },
      });
    }
    await removeSource(postPath("regen-orphan"));

    const result = await regenerateAllFromRepo(publishEnv());

    expect(result.removed).toBeGreaterThanOrEqual(1);
    expect(await countRows("posts", "WHERE slug = ?1", "regen-orphan")).toBe(0);
    expect(await countRows("search_docs", "WHERE doc_uid = ?1", "post:regen-orphan")).toBe(0);
    expect(await countRows("media_refs", "WHERE source_id = ?1", "regen-orphan")).toBe(0);
    expect(await countRows("posts", "WHERE slug = ?1", "regen-kept")).toBe(1);
  });
});
