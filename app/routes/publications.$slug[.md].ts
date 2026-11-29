import { getPublishedPublicationMarkdown } from "~/db/publications";
import { getEnv } from "~/lib/context";
import { twinNotFound, twinResponse } from "~/lib/markdown-twin";
import { PUBLICATIONS_CACHE_TAG, paperPath } from "~/lib/publications/paths.mjs";
import type { Route } from "./+types/publications.$slug[.md]";

/**
 * A paper's markdown twin at `/research/publications/<slug>.md`, read from the same row as its page
 * (app/lib/publications/twin.mjs builds it), so an agent reads the facts a person does and an edit through
 * Carrel reaches both at once. A draft answers 404 like its page.
 *
 * The headers carry the cache tag a save purges. NOINDEX because a paper page is a Scholar submission
 * and a second indexable URL with the same title and abstract is the duplicate that costs it its ranking;
 * the twin is for agents, and llms.txt is where they are told about it. The canonical link names the page.
 */
export async function loader({ params, context }: Route.LoaderArgs) {
  const slug = params.slug;
  const markdown = slug ? await getPublishedPublicationMarkdown(getEnv(context), slug) : null;
  if (markdown === null) {
    return twinNotFound();
  }
  return twinResponse(markdown, paperPath(slug as string), PUBLICATIONS_CACHE_TAG);
}
