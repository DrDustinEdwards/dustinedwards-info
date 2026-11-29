import { twinResponse } from "~/lib/markdown-twin";
import { featuresMarkdown, FEATURES_PATH } from "~/lib/features.mjs";
import { SITE_ORIGIN, publicHtmlHeaders } from "~/lib/seo";

/** The markdown twin of /features, drawn from the same list as the page, so an agent reads every card a person does. */
export function loader() {
  // The pages' own tag, so one purge reaches every page and twin.
  return twinResponse(
    featuresMarkdown(SITE_ORIGIN),
    FEATURES_PATH,
    publicHtmlHeaders()["Cache-Tag"],
  );
}
