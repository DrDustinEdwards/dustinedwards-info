// The phage kind of Carrel's /content group (docs/PHAGES.md): ids are `phage.<slug>` (the registry encodes them),
// the slug being the phage's name in lower case (content/phages/acorn15.md). A saved phage is drawn into
// /research/phages.

import { listPhageRows } from "~/db/phages";
import { fileKindHandler } from "~/lib/carrel/file-kind-handler.server";
import { PHAGES_PAGE_PATH, phagePath } from "~/lib/phages/compile.mjs";
import { PHAGE_SLUG, savePhage } from "~/lib/phages/save.server";

export const phageHandler = (env: Env) =>
  fileKindHandler(env, {
    kind: "phage",
    slug: PHAGE_SLUG,
    badSlug: (slug) =>
      `"${slug}" is not a phage file key; a phage is named for its name in lower case, such as acorn15.`,
    noDraft:
      "A phage has no draft state, so it cannot be unpublished. To remove a phage, delete its file from " +
      "content/phages/ in a commit; the next content sync removes its row and redraws the table.",
    file: phagePath,
    // A row of the table, and a section, on the phages page.
    shownAt: (slug) => `${PHAGES_PAGE_PATH}#${slug}`,
    title: (slug, name) => name ?? slug,
    rows: listPhageRows,
    row: (env, slug) =>
      env.DB.prepare(`SELECT name, synced_at FROM phages WHERE slug = ?1`)
        .bind(slug)
        .first<{ name: string; synced_at: number }>(),
    save: savePhage,
  });
