import {
  getProcedureByPath,
  getPublishedProcedureMarkdown,
  listPublishedRecordsOfProfile,
} from "~/db/procedures";
import { getEnv } from "~/lib/context";
import { twinNotFound, twinResponse } from "~/lib/markdown-twin";
import { libraryItems } from "~/kb/procedures/library.mjs";
import { workflowContext, workflowMarkdown } from "~/kb/procedures/library-workflow.mjs";
import { withLineage } from "~/kb/procedures/lineage.mjs";
import { lineageFor } from "~/kb/procedures/lineage.server";
import { proofMarkdown } from "~/kb/procedures/proof.mjs";
import { proofFor } from "~/kb/procedures/proof.server";
import { PROCEDURES_CACHE_TAG } from "~/kb/procedures/route";
import { SITE_ORIGIN } from "~/lib/seo";

import type { Route } from "./+types/procedure[.md]";

/**
 * A procedure's markdown twin at `<page>.md`, generated from the same file as the page
 * (app/kb/procedures/render.mjs), so an agent reads the facts a person does. Drafts answer 404.
 */
export async function loader({ request, context }: Route.LoaderArgs) {
  const path = new URL(request.url).pathname.replace(/\.md$/, "");
  const env = getEnv(context);
  const stored = await getPublishedProcedureMarkdown(env, path);
  if (stored === null) {
    return twinNotFound();
  }
  // A protocol's place in the phage workflow depends on the other protocols, so it is added here, not stored in the row.
  const workflow = workflowMarkdown(
    workflowContext(libraryItems(await listPublishedRecordsOfProfile(env, "protocol")), path),
    SITE_ORIGIN,
  );
  // Proof of use is slugs in the file; the twin gives the papers' titles and the phages' names, as the page does.
  const row = await getProcedureByPath(env, path);
  const proof = proofMarkdown(await proofFor(env, row?.record.proofOfUse ?? null), SITE_ORIGIN);
  const extra = [workflow, proof].filter(Boolean).join("\n\n");
  // A variant's parent by its title and address, as the page's "Based on" (P3).
  const named = row
    ? withLineage(stored, row.record, await lineageFor(env, row.record), SITE_ORIGIN)
    : stored;
  const markdown = extra ? `${named.trimEnd()}\n\n${extra}\n` : named;
  return twinResponse(markdown, path, PROCEDURES_CACHE_TAG);
}
