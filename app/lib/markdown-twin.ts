import { markdownResponse as prelumMarkdownResponse } from "@drdustinedwards/site-helpers/llms";
import { textResponse } from "@dustinedwards/site-runtime/http";

import { cacheTags, NO_STORE_CACHE_CONTROL, SHARED_CACHE_CONTROL, SITE_ORIGIN } from "./seo";

export function linkToMarkdown(slug: string) {
  return alternateMarkdownLink(`/writing/${slug}.md`);
}

/** `path` includes the `.md`. Absolute, so it matches the blog twin and `canonicalLink`. */
function alternateMarkdownLink(path: string) {
  return `<${SITE_ORIGIN}${path}>; rel="alternate"; type="text/markdown"`;
}

/**
 * The `Link` header a machine-only document carries to name the HTML page it stands for: a post's
 * twin names the post, llms.txt and llms-full.txt name the home page. Canonical, not alternate, so a
 * crawler that reaches the twin first credits the page instead. The paper twins are assets and set the
 * same header from public/_headers, where code cannot reach.
 */
export function canonicalLink(path: string) {
  return `<${SITE_ORIGIN}${path}>; rel="canonical"`;
}

/**
 * The negotiated `/writing/:slug` variant must never be stored: under `Vary: Accept, Cookie` a second
 * stored variant lets a cookie-bearing request HIT the cookieless one, skipping the Worker's
 * `private, no-store` downgrade. Do not "optimize" it to `SHARED_CACHE_CONTROL`.
 */
export function markdownResponse(slug: string, body: string, cacheControl: string) {
  // Only the never-stored response is the negotiated one, so only it varies on Accept and needs no purge tag.
  const negotiated = cacheControl === NO_STORE_CACHE_CONTROL;
  return prelumMarkdownResponse(body, {
    vary: negotiated,
    canonical: `${SITE_ORIGIN}/writing/${slug}`,
    headers: {
      "cache-control": cacheControl,
      ...(negotiated ? {} : { "cache-tag": cacheTags(slug) }),
    },
  });
}

/**
 * A page's twin at its own `.md` address: one form, so no `Vary`; shared-cached under the tag a save purges; never
 * indexed, because the HTML page at `page` is the one to index.
 */
export function twinResponse(body: string, page: string, cacheTag: string) {
  return prelumMarkdownResponse(body, {
    vary: false,
    canonical: `${SITE_ORIGIN}${page}`,
    headers: {
      "cache-control": SHARED_CACHE_CONTROL,
      "cache-tag": cacheTag,
      "x-robots-tag": "noindex",
    },
  });
}

export const twinNotFound = () => textResponse("Not found\n", 404);
