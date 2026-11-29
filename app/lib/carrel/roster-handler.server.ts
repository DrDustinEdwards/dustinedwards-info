// The roster kind of Carrel's /content group (docs/ROSTER.md): ids are `roster.<year>` (the registry encodes them),
// the year being the cohort's file key (content/roster/2025.md).

import { listRosterRows } from "~/db/roster";
import { fileKindHandler } from "~/lib/carrel/file-kind-handler.server";
import { ROSTER_PAGE_PATH, rosterPath } from "~/lib/roster/compile.mjs";
import { COHORT_SLUG, saveRoster } from "~/lib/roster/save.server";

export const rosterHandler = (env: Env) =>
  fileKindHandler(env, {
    kind: "roster",
    slug: COHORT_SLUG,
    badSlug: (slug) =>
      `"${slug}" is not a cohort file key; a cohort is named for its year, such as 2025.`,
    noDraft:
      "A roster cohort has no draft state, so it cannot be unpublished. To remove a cohort, delete its file " +
      "from content/roster/ in a commit; the next content sync removes its row.",
    file: rosterPath,
    // Listed on the program page, under its heading.
    shownAt: (slug) => `${ROSTER_PAGE_PATH}#year-${slug}`,
    // A cohort is named only by its year.
    title: (slug) => `${slug} cohort`,
    rows: listRosterRows,
    row: (env, slug) =>
      env.DB.prepare(`SELECT synced_at FROM roster WHERE slug = ?1`)
        .bind(slug)
        .first<{ synced_at: number }>(),
    save: saveRoster,
  });
