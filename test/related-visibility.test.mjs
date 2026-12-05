/* A related list holds only published posts. Carrel holds a scheduled post until its time, so a post's date
 * decides nothing here. The list is stored at write time; `blog.$slug.tsx` re-checks it at read time, which
 * `check:browser` covers. */

import test from "node:test";
import assert from "node:assert/strict";

import { withRelated } from "../app/lib/content/pipeline.mjs";

const YEAR = 365 * 24 * 60 * 60 * 1000;
const past = new Date(Date.now() - YEAR).toISOString();

/** @param {object} over */
const post = (over) => ({
  slug: "x",
  title: "X",
  tags: ["cloudflare"],
  draft: false,
  publishAt: past,
  ...over,
});

const CORPUS = [
  post({ slug: "live-one", title: "Live one" }),
  post({ slug: "live-two", title: "Live two" }),
  post({ slug: "a-draft", title: "A draft", draft: true }),
];

const relatedFor = (slug) => {
  const out = withRelated(CORPUS).find((p) => p.slug === slug);
  return out.related.map((r) => r.slug);
};

await test("CONTROL: a published post DOES get its published neighbor", () => {
  assert.deepEqual(relatedFor("live-one"), ["live-two"]);
});

await test("a draft is absent from a related list", () => {
  assert.ok(!relatedFor("live-one").includes("a-draft"));
});

await test("a post that becomes visible in the past IS included", () => {
  // The other direction of the same rule: `publishAt` in the past is visible,
  // and a filter that excluded it would hide most of the site.
  const corpus = [
    post({ slug: "anchor" }),
    post({ slug: "just-live", publishAt: new Date(Date.now() - 1000).toISOString() }),
  ];
  const out = withRelated(corpus).find((p) => p.slug === "anchor");
  assert.deepEqual(
    out.related.map((r) => r.slug),
    ["just-live"],
  );
});

await test("a post with NO publish date is treated as published, not as hidden", () => {
  /* `publishAt` absent means "publish immediately", not "never": excluding it would hide every
   * post that never set one. */
  const corpus = [post({ slug: "anchor" }), post({ slug: "dateless", publishAt: null })];
  const out = withRelated(corpus).find((p) => p.slug === "anchor");
  assert.deepEqual(
    out.related.map((r) => r.slug),
    ["dateless"],
  );
});
