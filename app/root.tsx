import {
  Links,
  Meta,
  Outlet,
  Scripts,
  ScrollRestoration,
  useMatches,
  useRouteLoaderData,
} from "react-router";
import { SITE_SCRIPT } from "virtual:islands";

import { iconLinks } from "@drdustinedwards/site-helpers/icons";
import { cloudflareBeaconPinned, searchForAgentsMeta } from "@dustinedwards/site-runtime/csp";
import { errorTitle } from "capsomer/react/error-page";
import { ThemeColor } from "capsomer/react/theme-switch";

import { SiteErrorPage } from "~/components/error-page";
import { getNonce } from "~/lib/context";
import { PRELOADS } from "~/lib/preloads";
import { SITE, SITE_ORIGIN } from "~/lib/seo";
import { WEB_ANALYTICS_BEACON, WEB_ANALYTICS_TOKEN } from "~/lib/site-origin.mjs";
import { colorSchemeMeta, themeAttribute, themeFromRequest } from "~/lib/theme";

import type { Route } from "./+types/root";

// `?url`, not a bare import, which would fold the math bytes into the stylesheet every page links.
import katexCssUrl from "./styles/katex.generated.css?url";

export function loader({ request, context }: Route.LoaderArgs) {
  // The nonce is carried through the loader because `Layout` cannot reach the request context.
  // Every render's (site-runtime ./worker), renewed per reader on a stored page.
  return { theme: themeFromRequest(request), nonce: getNonce(context) };
}

/**
 * Only on the error path: an unmatched URL matches no route but this one, so without it the 404 page
 * has no title (WCAG 2.4.2). A matched route's own `meta` wins, so its not-found title stands.
 */
export function meta({ error }: Route.MetaArgs) {
  return error ? [{ title: errorTitle(error, SITE.name) }] : [];
}

export const links: Route.LinksFunction = () => [
  // `links` from every matched route are merged and `meta` is NOT, so these ride on every page.
  ...iconLinks(),
  // feed+json although served as application/json: readers scan autodiscovery for the feed types.
  {
    rel: "alternate",
    type: "application/rss+xml",
    title: `${SITE.name} blog`,
    href: `${SITE_ORIGIN}/writing/rss.xml`,
  },
  {
    rel: "alternate",
    type: "application/atom+xml",
    title: `${SITE.name} blog`,
    href: `${SITE_ORIGIN}/writing/atom.xml`,
  },
  {
    rel: "alternate",
    type: "application/feed+json",
    title: `${SITE.name} blog`,
    href: `${SITE_ORIGIN}/writing/feed.json`,
  },
  // Every page's preloads, also sent as the Early Hints `Link` header (app/lib/preloads.ts).
  ...PRELOADS.links,
];

const THEME_GROUND = { light: "#fdfdfe", dark: "#0e0c12" };

export function Layout({ children }: { children: React.ReactNode }) {
  // Layout also renders the error boundary, where the root loader may not have run.
  const data = useRouteLoaderData<typeof loader>("root");
  const theme = data ? themeAttribute(data.theme) : undefined;
  // No fallback: a made-up nonce would satisfy the markup while matching nothing in the header.
  const nonce = data?.nonce;

  // Hydration is opt-in by route (`handle = { hydrate: true }`).
  const matches = useMatches();
  const hydrates = matches.some(
    (match) => (match.handle as { hydrate?: boolean } | undefined)?.hydrate === true,
  );
  // The admin and lab planes are Capsomer's shell, which brings its own skip link and none of the public CSS.
  const adminPlane = matches.some(
    (match) => match.id === "routes/admin" || match.id === "routes/workspace",
  );

  // Not React's `precedence` hoisting: it lifts the sheet above the color-scheme meta, which must
  // arrive before the first stylesheet request.
  const postData = useRouteLoaderData("routes/blog.$slug") as { hasMath?: boolean } | undefined;
  const linksMath = postData?.hasMath === true;

  return (
    <html lang="en" data-theme={theme} data-cap-site="dustinedwards">
      <head>
        <meta charSet="utf-8" />
        {/* Before any stylesheet: data-theme means nothing to the browser until the CSS is parsed. */}
        <meta name="color-scheme" content={colorSchemeMeta(data?.theme ?? "system")} />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <meta name="text-scale" content="scale" />
        {/* Literal hexes, the palette's ground: browser chrome does not resolve a custom property. */}
        <ThemeColor choice={theme ?? null} ground={THEME_GROUND} />
        <Meta />
        {/* <Links> takes a nonce from the framework context and has no opt-out. */}
        <Links />
        {/* After <Links /> so a site rule wins over the upstream katex rule. No `precedence`: React
            would lift the element above the color-scheme meta. */}
        {linksMath ? <link rel="stylesheet" href={katexCssUrl} /> : null}
        {/* Starts every <template data-island> once the document is parsed (devkit's startIslands, app/site.ts).
            Same-origin, so 'self' allows it with no hash; it carries the render's nonce like every script, and the
            build's integrity, which Integrity-Policy needs of it (devkit's SITE_SCRIPT). */}
        <script {...SITE_SCRIPT} defer nonce={nonce} />
        {/* Every page leaves with no-transform (workers/app.ts), so Cloudflare adds neither of these and a public page
            writes them itself: the Search for Agents lines and the Web Analytics beacon. Not on the admin planes. */}
        {adminPlane
          ? null
          : searchForAgentsMeta(SITE_ORIGIN).map((line) => <meta key={line.name} {...line} />)}
        {adminPlane ? null : (
          <script
            {...cloudflareBeaconPinned(WEB_ANALYTICS_TOKEN)}
            data-cf-beacon={WEB_ANALYTICS_BEACON}
            nonce={nonce}
            suppressHydrationWarning
          />
        )}
      </head>
      <body>
        {adminPlane ? null : (
          <a className="cap-skip" href="#main">
            Skip to content
          </a>
        )}
        {children}
        {/* JSON-LD blocks carry no nonce: `script-src` does not gate application/ld+json. */}
        {hydrates ? (
          <>
            <ScrollRestoration nonce={nonce} />
            <Scripts nonce={nonce} />
          </>
        ) : null}
      </body>
    </html>
  );
}

export default function App() {
  return <Outlet />;
}

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps) {
  return <SiteErrorPage error={error} />;
}
