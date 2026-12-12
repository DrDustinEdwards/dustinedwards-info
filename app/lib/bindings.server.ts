// cloudflare.config.ts names its Durable Objects and entrypoints by export name, which cf types as a bare namespace or
// loopback (a typed `cf-worker` entrypoint would make Env depend on workers/app.ts, which depends on Env). These give each
// its class: the old `wrangler types` output, kept in one place.
import type { AskBudget, CronLock, Renderer } from "../../workers/app";

export const askBudgetOf = (env: Env) =>
  env.ASK_BUDGET as unknown as DurableObjectNamespace<AskBudget>;

export const cronLockOf = (env: Env) =>
  env.CRON_LOCK as unknown as DurableObjectNamespace<CronLock>;

/** The Renderer entrypoint the gateway calls through its loopback. */
export const rendererOf = (loopback: object) =>
  (loopback as { Renderer: unknown }).Renderer as Service<Renderer>;
