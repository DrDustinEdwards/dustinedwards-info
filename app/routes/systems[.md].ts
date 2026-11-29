import { modelMarkdown, systemMarkdown } from "capsomer/behavior/system-model";
import { data } from "react-router";

import { twinResponse } from "~/lib/markdown-twin";
import { SITE_ORIGIN, publicHtmlHeaders } from "~/lib/seo";
import { SYSTEMS_PATH, loadSystemModel, systemPath, twinOptions } from "~/lib/systems.mjs";

import type { Route } from "./+types/systems[.md]";

import rawModel from "../../data/system-model.json";

const MODEL = loadSystemModel(rawModel);

/**
 * The markdown twins of /systems and of each /systems/<id>, drawn from the same model as the pages and holding every
 * fact they show, so an agent reads what a person does. An id the model lacks answers 404, as its page does.
 */
export function loader({ params }: Route.LoaderArgs) {
  const id = (params as { id?: string }).id;
  const options = twinOptions(MODEL, SITE_ORIGIN);
  const body =
    id === undefined ? modelMarkdown(MODEL, options) : systemMarkdown(MODEL, id, options);
  if (body === null) throw data(null, { status: 404 });
  // The pages' own tag, so one purge reaches every page and twin.
  return twinResponse(
    `${body}
`,
    id === undefined ? SYSTEMS_PATH : systemPath(id),
    publicHtmlHeaders()["Cache-Tag"],
  );
}
