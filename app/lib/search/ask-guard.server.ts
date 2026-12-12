// Every generated answer bills Workers AI and the route is public. Nothing reaches the model until
// rate, cache and daily budget have passed, and budget sits AFTER the cache so a hit costs nothing.

import { limitHit } from "~/lib/rate-limit.mjs";
import { answerKey } from "@dustinedwards/site-runtime/ai-ask";
import { pacedAllowance, secondsPerPacedUnit } from "@dustinedwards/site-runtime/ai-caps";
import { askBudgetOf } from "~/lib/bindings.server";

/** Per IP per minute: more than a reading human asks, far less than a loop wants. */
const ASK_RATE_LIMIT = 5;
export const ASK_RATE_LIMIT_PERIOD_SECONDS = 60;

/** A ceiling on the bill: a number a real reader never reaches and a scraper will. */
const DAILY_ANSWER_BUDGET = 200;

/** Without a burst the first question after UTC midnight is refused: the paced share is zero at 00:00:01. */
const ASK_BURST_ALLOWANCE = 25;

/** How long a cached answer stays valid. Also the ceiling on staleness. */
const ANSWER_CACHE_TTL_SECONDS = 60 * 60 * 24 * 7;

const ANSWER_CACHE_PREFIX = "ask:answer:";

export interface CachedAnswer {
  answer: string;
  chunks: unknown[];
}

/** The question normalized (no stemming or stopword dropping: differently worded questions must not share an answer), hashed. */
export function questionKey(question: string): Promise<string> {
  return answerKey(question, ANSWER_CACHE_PREFIX);
}

interface GuardVerdict {
  ok: boolean;
  retryAfter?: number;
  reason?: "rate" | "budget" | "unprotected";
}

/** Fails closed without the binding, so removing it disables Ask rather than unprotecting it. */
export async function checkAskRate(env: Env, ip: string): Promise<GuardVerdict> {
  // Keyed by IP alone, not IP plus question: the point is to cap how often one caller can spend.
  const verdict = await limitHit(env, `ip:${ip}`, ASK_RATE_LIMIT, ASK_RATE_LIMIT_PERIOD_SECONDS);
  if (verdict.status === "ok") return { ok: true };
  return {
    ok: false,
    reason: verdict.status === "unavailable" ? "unprotected" : "rate",
    retryAfter: verdict.retryAfterSeconds,
  };
}

/**
 * Only on a cache miss. Reserve-then-generate, so two concurrent requests cannot both pass on one read;
 * never refunded on failure, since under-counting would make the ceiling a suggestion.
 */
/** The one counter for the whole site's daily answer budget. */
const singleton = (env: Env) => {
  const ask = askBudgetOf(env);
  return ask.get(ask.idFromName("global"));
};

export async function reserveAskBudget(env: Env): Promise<GuardVerdict> {
  const budget = singleton(env);

  // Paced, so exhausting the ceiling denies Ask for minutes rather than until UTC midnight.
  const ceiling = pacedAllowance(DAILY_ANSWER_BUDGET, ASK_BURST_ALLOWANCE, new Date());
  const { ok } = await budget.consume(ceiling);
  if (!ok) {
    // Not seconds-until-midnight: under pacing that would be wrong by up to a day.
    return { ok: false, reason: "budget", retryAfter: secondsPerPacedUnit(DAILY_ANSWER_BUDGET) };
  }
  return { ok: true };
}

export async function readAskBudget(
  env: Env,
): Promise<{ day: string; count: number; limit: number }> {
  const budget = singleton(env);
  const { day, count } = await budget.peekBudget();
  return { day, count, limit: DAILY_ANSWER_BUDGET };
}

export async function resetAskBudget(env: Env): Promise<void> {
  const budget = singleton(env);
  await budget.reset();
}

export async function readCachedAnswer(env: Env, key: string): Promise<CachedAnswer | null> {
  const cached = await env.APP_KV.get(key, "json");
  if (!cached || typeof cached !== "object") return null;
  const value = cached as Partial<CachedAnswer>;
  if (typeof value.answer !== "string" || !Array.isArray(value.chunks)) return null;
  return { answer: value.answer, chunks: value.chunks };
}

/** For an entry whose citations are no longer public. A delete by name is consistent; list is not. */
export async function dropCachedAnswer(env: Env, key: string): Promise<void> {
  await env.APP_KV.delete(key);
}

export async function writeCachedAnswer(env: Env, key: string, value: CachedAnswer): Promise<void> {
  // An empty answer is a failed generation; caching it would serve the failure for a week.
  if (value.answer.trim().length === 0) return;
  await env.APP_KV.put(key, JSON.stringify(value), {
    expirationTtl: ANSWER_CACHE_TTL_SECONDS,
  });
}

/**
 * Invalidated rather than keyed by generation, which would cost a second KV read on every request.
 * KV list is eventually consistent, so an answer written just before a sync can survive until its TTL.
 */
export async function invalidateAnswerCache(env: Env): Promise<number> {
  let cursor: string | undefined;
  let deleted = 0;
  for (;;) {
    const page = await env.APP_KV.list({ prefix: ANSWER_CACHE_PREFIX, cursor });
    for (const key of page.keys) {
      await env.APP_KV.delete(key.name);
      deleted += 1;
    }
    if (page.list_complete) break;
    cursor = page.cursor;
  }
  return deleted;
}
