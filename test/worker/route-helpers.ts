import { createExecutionContext, env, waitOnExecutionContext } from "cloudflare:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { RouterContextProvider, createRoutesStub } from "react-router";
import { expect, vi } from "vitest";

import { runTool } from "~/lib/operator/api.server";
import { loader as procedureLoader } from "~/routes/procedure";
import { carrelStep } from "~/lib/carrel/site-api.server";
import worker, { Renderer } from "../../workers/app";
import {
  cloudflareContext,
  documentHandlerContext,
  getEnv,
  getExecutionContext,
} from "~/lib/context";
import { loader as sitemapLoader } from "~/routes/sitemap";
import { SITE_ORIGIN } from "~/lib/seo";
import { source, versionOf } from "./source-stub";
import { testEnv } from "./test-env";

/**
 * Driving route modules directly: the router context their loaders read, the middleware chain in
 * front of them, a rendered route component, and the frozen clock the rate-limit cases need.
 */

/** The router context a loader or action reads its bindings from, `overrides` spread over the env. */
export function routeContext(
  ctx: ExecutionContext = createExecutionContext(),
  overrides: object = {},
) {
  const context = new RouterContextProvider();
  context.set(cloudflareContext, { env: { ...env, ...overrides } as never, ctx });
  return context;
}

/**
 * A request through Carrel's gateway step (workers/app.ts), with the kit's in-process render taken from the
 * context's document handler, which a case sets to stand in for the app build a test has not got. Off the step's
 * paths the gateway passes it on to the site's 404, which this answers in its place.
 */
export async function carrelRequest({
  request,
  context,
}: {
  request: Request;
  context: RouterContextProvider;
}): Promise<Response> {
  const render = context.get(documentHandlerContext);
  const kit = {
    url: new URL(request.url),
    render: (page: Request, extra?: { set?: (context: RouterContextProvider) => void }) => {
      if (!render) throw new Error("the case set no document handler on the context");
      return render(page, extra?.set ?? (() => {}));
    },
    stylesheets: async () => [],
    purgeAfterWrite: () => {},
    secure: (response: Response) => response,
  };
  const answer = await carrelStep(
    request,
    getEnv(context),
    getExecutionContext(context) as ExecutionContext,
    kit,
  );
  return answer ?? new Response("Not found", { status: 404 });
}

/** A GET to Carrel's API with the site key, through the gateway step. */
export const carrelGet = (url: string) =>
  carrelRequest({
    request: new Request(url, { headers: carrelHeaders() }),
    context: routeContext(),
  });

/** A JSON write to Carrel's API with the site key, through the gateway step. */
export const carrelSend = (method: "PUT" | "POST", url: string, body: unknown) =>
  carrelRequest({
    request: new Request(url, { method, headers: carrelHeaders(), body: JSON.stringify(body) }),
    context: routeContext(),
  });

/** Unpublishes `id` through Carrel and checks its file now says draft; returns the draft's version. */
export async function carrelUnpublish(url: string, file: string) {
  const down = await carrelSend("POST", `${url}/unpublish`, {
    expectedVersion: await versionOf(file),
    changeId: "chg-down",
  });
  expect(down.status, await down.clone().text()).toBe(200);
  const body = (await down.json()) as { status: string; version: string };
  expect(body.status).toBe("draft");
  expect(await source(file)).toMatch(/^draft: true$/m);
  return body.version;
}

/** Publishes the draft at `version` back through Carrel. */
export async function carrelRepublish(url: string, version: string) {
  const up = await carrelSend("POST", `${url}/publish`, {
    expectedVersion: version,
    changeId: "chg-up",
  });
  expect(up.status, await up.clone().text()).toBe(200);
  expect(await up.json()).toMatchObject({ status: "published" });
}

function carrelHeaders() {
  return {
    authorization: `Bearer ${testEnv.CARREL_SITE_KEY}`,
    "content-type": "application/json",
    "cf-connecting-ip": "203.0.113.9",
  };
}

/**
 * A save's purge goes to the Renderer over the Worker's loopback (cache-purge.server.ts), which Miniflare cannot purge:
 * each purge's tags go to `purge` in its place, answered with its `success`.
 */
export function recordPurges(
  purge: (options: { tags: string[] }) => Promise<{ success: boolean }>,
) {
  vi.spyOn(Renderer.prototype, "purgePages").mockImplementation(
    async (_why: string, tags: string[] = []) => (await purge({ tags })).success,
  );
}

/**
 * The tags the recorded purges asked for. A save starts its purge in the background (cache-purge.server.ts), so this
 * waits for the first one and lets the rest land. Each tag is listed once: a purge the test before started can land late.
 */
export async function purgedTagsOf(purge: { mock: { calls: [{ tags: string[] }][] } }) {
  await vi.waitFor(() => expect(purge.mock.calls.length).toBeGreaterThan(0));
  await new Promise((resolve) => setTimeout(resolve, 20));
  return [...new Set(purge.mock.calls.flatMap(([options]) => options.tags))];
}

type Middleware = (args: never, next: () => Promise<unknown>) => Promise<unknown>;

/** Runs `args` through each middleware in order and then `handler`, as the router would. */
export function throughMiddleware(
  middleware: readonly unknown[],
  handler: (args: never) => unknown,
  args: never,
): Promise<unknown> {
  const run = async (index: number): Promise<unknown> => {
    const step = middleware[index] as Middleware | undefined;
    return step ? step(args, () => run(index + 1)) : handler(args);
  };
  return run(0);
}

/** Renders a route component at `url` with the props the router would hand it. */
export function renderRoute(
  path: string,
  Component: unknown,
  props: Record<string, unknown>,
  url: string = path,
) {
  const Stub = createRoutesStub([
    {
      path,
      Component: () => createElement(Component as never, { ...props, params: {}, matches: [] }),
    },
  ]);
  return renderToStaticMarkup(createElement(Stub, { initialEntries: [url] }));
}

/** The whitespace-collapsed text of every element matching `selector`, in document order. */
export async function textsOf(html: string, selector: string): Promise<string[]> {
  const texts: string[] = [];
  await new HTMLRewriter()
    .on(selector, {
      element() {
        texts.push("");
      },
      text(chunk) {
        const last = texts.length - 1;
        texts[last] = (texts[last] ?? "") + chunk.text;
      },
    })
    .transform(new Response(html))
    .text();
  return texts.map((t) => t.replace(/\s+/g, " ").trim());
}

/**
 * On a ten-minute boundary, so it is on every shorter one too: a case that advances by a window
 * length lands exactly on the next one, and the arithmetic under test is the limiter's.
 */
export const WINDOW_START = Date.UTC(2026, 8, 4, 12, 0, 0);

/**
 * Freezes `Date` at WINDOW_START. The limiters key on a FIXED wall-clock window, so a boundary
 * crossed mid-loop would reset the count and the refusal would arrive late or never. Only `Date`
 * is faked; the Durable Object call underneath is real RPC. Each file restores real timers in
 * `afterEach`, so a case failing mid-assertion cannot leak a frozen clock.
 */
export function freezeAtWindowStart() {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(WINDOW_START);
}

/**
 * Calls `call` up to `max` times, stopping at the first result `isRefusal` accepts. Returns that
 * refusal, or null if none came, and every result in call order, the refusal included.
 */
export async function untilRefused<T>(
  call: () => Promise<T>,
  isRefusal: (result: T) => boolean,
  max: number,
): Promise<{ refusal: T | null; results: T[] }> {
  const results: T[] = [];
  for (let i = 0; i < max; i += 1) {
    const result = await call();
    results.push(result);
    if (isRefusal(result)) return { refusal: result, results };
  }
  return { refusal: null, results };
}

/** The paths the sitemap lists, relative to the site origin. */
export async function sitemapPaths() {
  const res = (await sitemapLoader({
    request: new Request(`${SITE_ORIGIN}/sitemap.xml`),
    context: routeContext(),
    params: {},
  } as never)) as Response;
  return [...(await res.text()).matchAll(/<loc>([^<]+)<\/loc>/g)].map(
    (m) => (m[1] ?? "").slice(SITE_ORIGIN.length) || "/",
  );
}

/** The operator's door, as the sync and save tools see it. */
export const operatorEnv = () => env as unknown as Parameters<typeof runTool>[0];
export const operator = { kind: "operator", id: "test" } as const;

/** The compiled record of a procedure, as its page loader hands it to the route. */
/** A procedure's stored record, as its D1 row holds it; `{}` when there is no row. */
export async function storedProcedure<T = Record<string, unknown>>(slug: string): Promise<T> {
  const row = await testEnv.DB.prepare("SELECT record FROM procedures WHERE slug = ?1")
    .bind(slug)
    .first<{ record: string }>();
  return JSON.parse(row?.record ?? "{}") as T;
}

export async function procedureRecord(slug: string) {
  const out = await procedureLoader({
    request: new Request(`https://example.com/research/protocols/${slug}`),
    context: routeContext(),
    params: { slug },
  } as never);
  return out.record;
}

/** One request through the Worker's fetch, with the execution context settled: the response and its body. */
export async function fetchPage(path: string) {
  const ctx = createExecutionContext();
  const response = await worker.fetch(
    new Request(`https://example.com${path}`) as never,
    env as never,
    ctx,
  );
  const html = await response.text();
  await waitOnExecutionContext(ctx);
  return { response, html };
}
