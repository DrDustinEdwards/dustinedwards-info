import { refuseCrossSite } from "@dustinedwards/site-runtime/origin";
import { themeAction } from "capsomer/theme-server";

import type { Route } from "./+types/theme";

/** Capsomer's themeAction does the rest: reads the choice, sets the cookie, and returns to a same-origin Referer. */
export async function action({ request }: Route.ActionArgs) {
  /* An absent Origin is allowed: the no-script form post carries none. The literal "null" is refused. */
  return refuseCrossSite(request) ?? themeAction(request);
}

export function loader() {
  return new Response(null, { status: 303, headers: { Location: "/" } });
}
