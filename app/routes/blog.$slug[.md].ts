import { getBlogPostMarkdown } from "~/db";
import { getEnv } from "~/lib/context";
import { markdownResponse, twinNotFound } from "~/lib/markdown-twin";
import { SHARED_CACHE_CONTROL } from "~/lib/seo";
import type { Route } from "./+types/blog.$slug[.md]";

export async function loader({ params, context }: Route.LoaderArgs) {
  const post = await getBlogPostMarkdown(getEnv(context), params.slug);

  if (!post) {
    return twinNotFound();
  }

  /* Publicly cached: this URL has one representation, unlike the negotiated `/writing/:slug`. */
  return markdownResponse(params.slug, post.body, SHARED_CACHE_CONTROL);
}
