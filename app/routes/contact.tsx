import { PageShell } from "~/components/page-shell";
import { OWNER_FACULTY_PAGE, publicHtmlHeaders, siteHead } from "~/lib/seo";

// prose.css is route-scoped: a page using `.prose` without importing it renders unstyled.
import "~/styles/prose.css";
import { PROSE } from "~/lib/prose-context";

/** The site's general address; the About page publishes the same one. */
const EMAIL = "contact@dustinedwards.info";

export function headers() {
  // The shared builder, so the cache tag and policy match every public page. It sends no `Vary`: the theme is part of the cache key.
  return new Headers(publicHtmlHeaders());
}

export function meta() {
  return siteHead({
    title: "Contact",
    description:
      "How to reach Dustin Edwards: email, and his Tarleton State University faculty page.",
    path: "/contact",
  });
}

export default function Contact() {
  return (
    <PageShell rail={null}>
      <header className="page-head">
        <h1 className="cap-layout-grid">Contact</h1>
      </header>

      <div className="prose" {...PROSE}>
        <p>
          Email <a href={`mailto:${EMAIL}`}>{EMAIL}</a>.
        </p>
        <p>
          My office, phone and department details are on my{" "}
          <a href={OWNER_FACULTY_PAGE}>Tarleton State University faculty page</a>.
        </p>
      </div>
    </PageShell>
  );
}
