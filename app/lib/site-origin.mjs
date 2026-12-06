// The site's own address, in a plain module so the Worker, the prerender and the Node scripts read one value.
// Never derive absolute URLs from `request.url`: prerendering runs in Node with no request.
export const SITE_ORIGIN = "https://dustinedwards.info";
/** The Cloudflare Web Analytics site token for dustinedwards.info: public, it is in every page's beacon tag. */
export const WEB_ANALYTICS_TOKEN = "000167977dd94619889112c24865d522";
// The beacon's settings, the ones Cloudflare's own injection wrote. `r: 1` sends each report to this site's own
// /cdn-cgi/rum: cloudflareinsights.com answers 404 for a zone whose beacon Cloudflare manages (measured 2026-12-06),
// so without it nothing is counted. Until site-runtime's cloudflareBeaconPinned writes them itself (its next release).
export const WEB_ANALYTICS_BEACON = JSON.stringify({
  version: "2024.11.0",
  token: WEB_ANALYTICS_TOKEN,
  r: 1,
  spa: 2,
});

/** What the site calls itself when it fetches another service (Crossref, DataCite, feeds). */
export const SITE_USER_AGENT = `dustinedwards.info (+${SITE_ORIGIN})`;
