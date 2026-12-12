// The one reader of cloudflare.config.ts for the scripts (node strips the types, and the config's own imports resolve
// from node_modules). It hands back the Worker the config describes, and a view of it in the shape wrangler.jsonc had,
// which wrangler-surface.mjs, the colophon's binding table and the name lookups were written against. A binding kind this
// file does not know throws, so a new kind cannot go missing from the colophon unseen.

/** The D1 migrations directory: cf takes it as a flag (`--dir`) where wrangler had it in the config. */
const MIGRATIONS_DIR = "drizzle";

/**
 * The Worker the config describes.
 *
 * @param {{ preview?: boolean }} [options] preview: evaluate it as `cf previews deploy` does
 * @returns {Promise<any>}
 */
export async function loadWorker({ preview = false } = {}) {
  const module = await import(new URL("../../cloudflare.config.ts", import.meta.url).href);
  const config = module.default;
  const resolved =
    typeof config === "function" ? await config({ isPreview: preview, mode: undefined }) : config;
  return resolved.worker;
}

/**
 * The worker as wrangler.jsonc held it. Only what the scripts read is carried.
 *
 * @param {any} worker
 * @returns {any}
 */
function wranglerView(worker) {
  /** @type {any} */
  const view = {
    name: worker.name,
    compatibility_date: worker.compatibilityDate,
    compatibility_flags: worker.compatibilityFlags ?? [],
    cache: worker.cache,
    exports: Object.fromEntries(
      Object.entries(worker.exports ?? {}).flatMap(([name, entry]) =>
        /** @type {any} */ (entry).type === "worker"
          ? [[name, { type: "worker", cache: /** @type {any} */ (entry).cache }]]
          : [],
      ),
    ),
    triggers: {
      crons: (worker.triggers ?? [])
        .filter((/** @type {any} */ t) => t.type === "scheduled")
        .map((/** @type {any} */ t) => t.schedule),
    },
    d1_databases: [],
    kv_namespaces: [],
    r2_buckets: [],
    ai_search: [],
    durable_objects: { bindings: [] },
    send_email: [],
    ratelimits: [],
    queues: { producers: [], consumers: [] },
    vars: {},
  };
  for (const [binding, entry] of Object.entries(worker.env ?? {})) {
    const e = /** @type {any} */ (entry);
    switch (e.type) {
      case "d1":
        view.d1_databases.push({
          binding,
          database_name: e.name,
          database_id: e.id,
          migrations_dir: MIGRATIONS_DIR,
        });
        break;
      case "kv":
        view.kv_namespaces.push({ binding, id: e.id });
        break;
      case "r2":
        view.r2_buckets.push({ binding, bucket_name: e.name });
        break;
      case "ai-search":
        view.ai_search.push({ binding, instance_name: e.name });
        break;
      case "durable-object":
        view.durable_objects.bindings.push({ name: binding, class_name: e.exportName });
        break;
      case "images":
        view.images = { binding };
        break;
      case "browser":
        view.browser = { binding };
        break;
      case "version-metadata":
        view.version_metadata = { binding };
        break;
      case "assets":
        view.assets = { binding };
        break;
      case "send-email":
        view.send_email.push({ name: binding });
        break;
      case "rate-limit":
        view.ratelimits.push({ name: binding, namespace_id: e.namespace, simple: e.simple });
        break;
      case "queue":
        view.queues.producers.push({ binding, queue: e.name });
        break;
      case "text":
        view.vars[binding] = e.value;
        break;
      default:
        throw new Error(
          `cloudflare.config.ts binds ${binding} as "${e.type}", a kind scripts/lib/cloudflare-config.mjs does not read.`,
        );
    }
  }
  for (const trigger of worker.triggers ?? []) {
    if (trigger.type !== "queue") continue;
    view.queues.consumers.push({
      queue: trigger.name,
      max_batch_size: trigger.maxBatchSize,
      max_batch_timeout: trigger.maxBatchTimeout,
      max_retries: trigger.maxRetries,
      dead_letter_queue: trigger.deadLetterQueue,
    });
  }
  return view;
}

/**
 * @param {{ preview?: boolean }} [options]
 * @returns {Promise<any>}
 */
export async function loadWranglerView(options) {
  return wranglerView(await loadWorker(options));
}
